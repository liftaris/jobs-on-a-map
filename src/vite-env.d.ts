/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_MAPS_API_KEY?: string
  readonly VITE_GOOGLE_MAPS_ID?: string
  readonly VITE_GOOGLE_MAPS_TEST_MODE?: string
  readonly VITE_JOB_DATA_TEST_MODE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
