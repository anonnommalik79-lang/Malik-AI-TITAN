/** Detect ambiguous file/directory names on common extraction filesystems.
 * Input paths must already have passed the existing relative-path validation.
 */
export function assertNoProjectPathConflicts(paths: readonly string[]) {
  const seen = new Set<string>()
  for (const path of paths) {
    const key = path.normalize("NFC").toLowerCase()
    if (seen.has(key)) throw new Error("PROJECT_PATH_COLLISION")
    seen.add(key)
  }
  for (const path of seen) {
    const parts = path.split("/")
    for (let i = 1; i < parts.length; i++) {
      if (seen.has(parts.slice(0, i).join("/"))) throw new Error("PROJECT_FILE_DIRECTORY_COLLISION")
    }
  }
}
