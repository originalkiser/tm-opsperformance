export function resumableStorageUrl(supabaseUrl) {
  const url = new URL(supabaseUrl)
  if (url.hostname.endsWith('.supabase.co')) {
    url.hostname = url.hostname.replace(/\.supabase\.co$/, '.storage.supabase.co')
  }
  return new URL('/storage/v1/upload/resumable', url)
}
