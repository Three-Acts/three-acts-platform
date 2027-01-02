/** A dropped file, with the names of the folders it was in, outermost first. */
export type DroppedFile = { file: File; folders: string[] };

const openFile = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));

async function entriesOf(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  // Browsers hand out a large folder in parts. An empty part ends it.
  for (;;) {
    const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!part.length) return all;
    all.push(...part);
  }
}

async function readEntry(entry: FileSystemEntry, folders: string[]): Promise<DroppedFile[]> {
  // What an operating system keeps for itself, such as .DS_Store.
  if (folders.length && /^(?:\.|Thumbs\.db$|desktop\.ini$)/i.test(entry.name)) return [];
  if (entry.isFile) return [{ file: await openFile(entry as FileSystemFileEntry), folders }];
  const files: DroppedFile[] = [];
  for (const child of await entriesOf(entry as FileSystemDirectoryEntry)) files.push(...await readEntry(child, [...folders, entry.name]));
  return files;
}

/** Call it in the drop event itself: the browser empties the list right after. */
export function readDropped(transfer: Pick<DataTransfer, "items" | "files">): Promise<DroppedFile[]> {
  const entries = [...transfer.items].flatMap((item) => (item.kind === "file" && item.webkitGetAsEntry()) || []);
  if (!entries.some(({ isDirectory }) => isDirectory)) return Promise.resolve([...transfer.files].map((file) => ({ file, folders: [] })));
  return Promise.all(entries.map((entry) => readEntry(entry, []))).then((files) => files.flat());
}
