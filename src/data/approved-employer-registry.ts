import type { ApprovedEmployer } from './registry/types'
import { assertApprovedEmployerRegistry } from './registry/validation'

export const APPROVED_EMPLOYER_REGISTRY_VERSION = '2026-08-07.1'
const VERIFIED_AT = '2026-08-07'

const reviewedEmployers = [
  {
    sequence: 10,
    id: 'point72',
    name: 'Point72',
    domain: 'point72.com',
    logo: {
      path: '/logos/point72.png',
      sourceUrl:
        'https://point72.com/wp-content/uploads/2025/09/cropped-point72-favicon-270x270.png',
      sha256: '0cdc2bdaf9f2bc8610a64693e1a50c2324e04143ecc50e6350291e17a6b6ddfb',
      mediaType: 'image/png',
      width: 270,
      height: 270,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York office',
      address: '55 Hudson Yards, 10th Floor, New York, NY 10001',
      borough: 'manhattan',
      latitude: 40.7552063,
      longitude: -74.0017804,
      evidence: [
        { url: 'https://point72.com/locations/', kind: 'office', verifiedAt: VERIFIED_AT },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'point72',
      sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/point72/jobs?content=false',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 20,
    id: 'mammoth-brands',
    name: 'Mammoth Brands',
    domain: 'mammothbrands.com',
    logo: {
      path: '/logos/mammoth-brands.png',
      sourceUrl:
        'https://cdn.sanity.io/images/xo0k3v4q/production/c4a04b0d2919757ff10fdc3d96d577a136c6fa2d-256x256.png',
      sha256: '1c9c0de74395e2918048a60cfd67d71113f64bab0e5665960b7a358443c01758',
      mediaType: 'image/png',
      width: 256,
      height: 256,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York office',
      address: '75 Varick Street, Floor 9, New York, NY 10013',
      borough: 'manhattan',
      latitude: 40.7232851,
      longitude: -74.0063972,
      evidence: [
        {
          url: 'https://www.mammothbrands.com/termsofuse',
          kind: 'corporate',
          verifiedAt: VERIFIED_AT,
        },
        {
          url: 'https://www.mammothbrands.com/news/press-release-harry-s-inc-rebrands-as-mammoth-brands-to-reflect-growing-portfolio-of-brands',
          kind: 'corporate',
          verifiedAt: VERIFIED_AT,
        },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'mammothbrands',
      sourceUrl: 'https://www.mammothbrands.com/careers',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 30,
    id: 'datadog',
    name: 'Datadog',
    domain: 'datadoghq.com',
    logo: {
      path: '/logos/datadog.png',
      sourceUrl:
        'https://corp.dd-static.net/img/dd_logo_n_70x75.png?ch=Width,DPR&fit=max&auto=format&w=70&h=75',
      sha256: '33353b3c4c8ea40cea251df2f6013798dca326fc085898761a5cef2f1b2179ac',
      mediaType: 'image/png',
      width: 70,
      height: 75,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York headquarters',
      address: '620 8th Avenue, 45th Floor, New York, NY 10018',
      borough: 'manhattan',
      latitude: 40.7561707,
      longitude: -73.9902365,
      evidence: [
        {
          url: 'https://www.datadoghq.com/about/contact/',
          kind: 'headquarters',
          verifiedAt: VERIFIED_AT,
        },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'datadog',
      sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/datadog/jobs?content=false',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 40,
    id: 'mongodb',
    name: 'MongoDB',
    domain: 'mongodb.com',
    logo: {
      path: '/logos/mongodb.ico',
      sourceUrl: 'https://www.mongodb.com/assets/images/global/favicon.ico',
      sha256: '1143ff8a5619ad9d016e3d94462f44ae9047ab4ac4c39722d265c88961591a1a',
      mediaType: 'image/x-icon',
      width: 64,
      height: 64,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York office',
      address: '1633 Broadway, 38th Floor, New York, NY 10019',
      borough: 'manhattan',
      latitude: 40.7619612,
      longitude: -73.9843717,
      evidence: [
        {
          url: 'https://www.mongodb.com/company/office-locations',
          kind: 'office',
          verifiedAt: VERIFIED_AT,
        },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'mongodb',
      sourceUrl: 'https://boards-api.greenhouse.io/v1/boards/mongodb/jobs?content=false',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 50,
    id: 'ramp',
    name: 'Ramp',
    domain: 'ramp.com',
    logo: {
      path: '/logos/ramp.png',
      sourceUrl: 'https://ramp.com/favicon-32x32.png',
      sha256: '73a88497be61ace6361ea3a52661561d6f86c3b67c9df98982b0750cff3c59b9',
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York office',
      address: '28 West 23rd Street, Floor 2, New York, NY 10010',
      borough: 'manhattan',
      latitude: 40.7419332,
      longitude: -73.9908991,
      evidence: [
        { url: 'https://ramp.com/careers', kind: 'corporate', verifiedAt: VERIFIED_AT },
      ],
    },
    board: {
      provider: 'ashby',
      boardName: 'ramp',
      sourceUrl: 'https://api.ashbyhq.com/posting-api/job-board/ramp',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 60,
    id: 'spotify',
    name: 'Spotify',
    domain: 'spotify.com',
    evidenceDomains: ['lifeatspotify.com'],
    logo: {
      path: '/logos/spotify.png',
      sourceUrl: 'https://www.lifeatspotify.com/favicon-32x32.png',
      sha256: '0f1d5de26aff428d871556018ec68118f0ee62ef7d3fcb677e53eb2ca72c8d5b',
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'New York office',
      address: '4 World Trade Center, New York, NY 10007',
      borough: 'manhattan',
      latitude: 40.7102861,
      longitude: -74.011985,
      evidence: [
        {
          url: 'https://www.lifeatspotify.com/find-your-team/locations/new-york',
          kind: 'office',
          verifiedAt: VERIFIED_AT,
        },
      ],
    },
    board: {
      provider: 'lever',
      site: 'spotify',
      sourceUrl: 'https://api.lever.co/v0/postings/spotify?mode=json',
      verifiedAt: VERIFIED_AT,
    },
  },
] satisfies ApprovedEmployer[]

export const approvedEmployerRegistry: readonly ApprovedEmployer[] =
  assertApprovedEmployerRegistry(reviewedEmployers)
