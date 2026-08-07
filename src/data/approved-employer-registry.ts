import generatedRegistry from '../../data/registry/employers.json' with { type: 'json' }
import { assertApprovedEmployerRegistry } from './registry/validation'

if (generatedRegistry.schemaVersion !== 1) {
  throw new Error('Generated employer registry schemaVersion must be 1')
}
if (generatedRegistry.employerCount !== generatedRegistry.employers.length) {
  throw new Error('Generated employer registry count does not match its employers')
}

export const APPROVED_EMPLOYER_REGISTRY_VERSION = generatedRegistry.registryVersion
export const approvedEmployerRegistry = assertApprovedEmployerRegistry(generatedRegistry.employers)
