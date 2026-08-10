import { preconnect } from 'react-dom'

export async function loadOfficeMediaGallery() {
  preconnect('https://aerialview.googleapis.com')
  const { OfficeMediaGallery } = await import('./office-media-gallery')
  return { default: OfficeMediaGallery }
}
