#!/usr/bin/env python3
"""Join DOL LCA disclosure/worksite XLSX files into NYC employer nominations.

Uses only the Python standard library and never emits worker, wage, address,
or raw application payloads.
"""

import argparse
import json
import re
import zipfile
from pathlib import Path
from typing import TypedDict
from xml.etree import ElementTree as ET

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
NYC_COUNTIES = {"NEW YORK", "KINGS", "QUEENS", "BRONX", "RICHMOND"}
ELIGIBLE_STATUSES = {"CERTIFIED", "CERTIFIED - WITHDRAWN"}
TECHNICAL_SOC_PREFIXES = ("15-", "17-")


class EligibleCase(TypedDict):
    employerName: str
    matchedNycWorksite: bool


class CandidateState(TypedDict):
    name: str
    caseNumbers: set[str]
    sources: set[str]
    counties: set[str]


def column_index(reference: str) -> int:
    letters = re.match(r"[A-Z]+", reference)
    if not letters:
        return 0
    value = 0
    for char in letters.group(0):
        value = value * 26 + ord(char) - 64
    return value - 1


def shared_strings(archive: zipfile.ZipFile) -> list[str]:
    if "xl/sharedStrings.xml" not in archive.namelist():
        return []
    values: list[str] = []
    with archive.open("xl/sharedStrings.xml") as source:
        for _, element in ET.iterparse(source, events=("end",)):
            if element.tag == f"{NS}si":
                values.append("".join(node.text or "" for node in element.iter(f"{NS}t")))
                element.clear()
    return values


def worksheet_path(archive: zipfile.ZipFile) -> str:
    workbook = ET.fromstring(archive.read("xl/workbook.xml"))
    sheet = workbook.find(f"{NS}sheets/{NS}sheet")
    if sheet is None:
        raise RuntimeError("Workbook has no worksheet")
    relationship_id = sheet.attrib[
        "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
    ]
    relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
    for relationship in relationships.findall(f"{REL_NS}Relationship"):
        if relationship.attrib.get("Id") == relationship_id:
            target = relationship.attrib["Target"].lstrip("/")
            return target if target.startswith("xl/") else f"xl/{target}"
    raise RuntimeError("Worksheet relationship is missing")


def cell_value(cell: ET.Element, strings: list[str]) -> str:
    cell_type = cell.attrib.get("t")
    if cell_type == "inlineStr":
        return "".join(node.text or "" for node in cell.iter(f"{NS}t"))
    value = cell.find(f"{NS}v")
    if value is None or value.text is None:
        return ""
    if cell_type == "s":
        index = int(value.text)
        return strings[index] if 0 <= index < len(strings) else ""
    return value.text


def rows(path: Path):
    with zipfile.ZipFile(path) as archive:
        strings = shared_strings(archive)
        sheet = worksheet_path(archive)
        with archive.open(sheet) as source:
            for _, element in ET.iterparse(source, events=("end",)):
                if element.tag != f"{NS}row":
                    continue
                cells: dict[int, str] = {}
                for cell in element.findall(f"{NS}c"):
                    cells[column_index(cell.attrib.get("r", "A1"))] = cell_value(cell, strings)
                if cells:
                    width = max(cells) + 1
                    yield [cells.get(index, "") for index in range(width)]
                element.clear()


def normalized(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def table(path: Path, required: set[str]):
    iterator = rows(path)
    header = [normalized(value).upper() for value in next(iterator)]
    index = {name: position for position, name in enumerate(header)}
    missing = required - index.keys()
    if missing:
        raise RuntimeError(f"{path} is missing columns: {sorted(missing)}")

    def value(row: list[str], name: str) -> str:
        position = index.get(name)
        return normalized(row[position]) if position is not None and position < len(row) else ""

    return iterator, value


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--disclosure", action="append", required=True)
    parser.add_argument("--worksite", action="append", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--run-date", required=True)
    args = parser.parse_args()

    if len(args.disclosure) != len(args.worksite):
        raise RuntimeError("Provide one matching worksite file for every disclosure file")

    cases: dict[str, EligibleCase] = {}
    candidates: dict[str, CandidateState] = {}

    def add_candidate(name: str, case_number: str, source: str, county: str) -> None:
        if not name:
            return
        key = name.casefold()
        current = candidates.setdefault(
            key,
            {
                "name": name,
                "caseNumbers": set(),
                "sources": set(),
                "counties": set(),
            },
        )
        current["caseNumbers"].add(case_number)
        current["sources"].add(source)
        current["counties"].add(county.title())

    def apply_worksite(
        case_number: str,
        state: str,
        county: str,
        secondary_flag: str,
        secondary_name: str,
    ) -> None:
        case = cases.get(case_number)
        if case is None or state.upper() != "NY" or county.upper() not in NYC_COUNTIES:
            return
        case["matchedNycWorksite"] = True
        add_candidate(case["employerName"], case_number, "employer", county)
        if secondary_flag.upper() in {"Y", "YES", "TRUE", "1"} and secondary_name:
            add_candidate(secondary_name, case_number, "secondary-entity", county)

    disclosure_required = {"CASE_NUMBER", "CASE_STATUS", "SOC_CODE", "EMPLOYER_NAME"}
    for input_name in args.disclosure:
        iterator, value = table(Path(input_name), disclosure_required)
        for row in iterator:
            case_number = value(row, "CASE_NUMBER")
            if not case_number or case_number in cases:
                continue
            if value(row, "CASE_STATUS").upper() not in ELIGIBLE_STATUSES:
                continue
            if not value(row, "SOC_CODE").startswith(TECHNICAL_SOC_PREFIXES):
                continue
            employer_name = value(row, "EMPLOYER_NAME")
            if not employer_name:
                continue
            cases[case_number] = {
                "employerName": employer_name,
                "matchedNycWorksite": False,
            }
            apply_worksite(
                case_number,
                value(row, "WORKSITE_STATE"),
                value(row, "WORKSITE_COUNTY"),
                value(row, "SECONDARY_ENTITY"),
                value(row, "SECONDARY_ENTITY_BUSINESS_NAME"),
            )

    worksite_required = {"CASE_NUMBER", "WORKSITE_STATE", "WORKSITE_COUNTY"}
    for input_name in args.worksite:
        iterator, value = table(Path(input_name), worksite_required)
        for row in iterator:
            apply_worksite(
                value(row, "CASE_NUMBER"),
                value(row, "WORKSITE_STATE"),
                value(row, "WORKSITE_COUNTY"),
                value(row, "SECONDARY_ENTITY"),
                value(row, "SECONDARY_ENTITY_BUSINESS_NAME"),
            )

    accepted_cases = sum(1 for case in cases.values() if case["matchedNycWorksite"])
    output = {
        "schemaVersion": 1,
        "runDate": args.run_date,
        "joinKey": "CASE_NUMBER",
        "technicalSocPrefixes": list(TECHNICAL_SOC_PREFIXES),
        "acceptedCaseCount": accepted_cases,
        "candidateCount": len(candidates),
        "candidates": [
            {
                "name": candidate["name"],
                "caseCount": len(candidate["caseNumbers"]),
                "sources": sorted(candidate["sources"]),
                "counties": sorted(candidate["counties"]),
            }
            for candidate in sorted(candidates.values(), key=lambda item: item["name"].casefold())
        ],
    }
    Path(args.output).write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": args.output, "candidateCount": len(candidates)}))


if __name__ == "__main__":
    main()
