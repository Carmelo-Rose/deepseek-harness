/** Object-URL lifetime for a browser file preview. */
import { useEffect, useState } from 'react'

/**
 * Own one object URL for a file until the file changes or the consumer unmounts.
 * @param file - browser file to preview.
 * @returns the object URL, or undefined before the first effect commits.
 */
export function useObjectUrl(file: File): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => { URL.revokeObjectURL(next) }
  }, [file])
  return url
}
