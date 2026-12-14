/* The sidebar's folders, when the window saves its list : what is written is the window's list, plus the folders on disk the
   window has not been given yet (added by another program since it last read them). Kept apart from Electron so it can be tested */
export type FolderEntry = { id: string; name: string; open: boolean }

// known : the ids the window was last given, or last saved. A folder on disk that is in it and not in the window's list was removed by the user
export function mergeFolders(fromWindow: FolderEntry[], onDisk: FolderEntry[], known: ReadonlySet<string>): FolderEntry[] {
  const mine = new Set(fromWindow.map((f) => f.id))
  return [...fromWindow, ...onDisk.filter((f) => !mine.has(f.id) && !known.has(f.id))]
}
