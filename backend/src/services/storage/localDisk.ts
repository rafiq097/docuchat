import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

const uploadRoot = path.resolve(env.UPLOAD_DIR);

function resolveStoragePath(storageKey: string): string {
  const absolutePath = path.resolve(uploadRoot, storageKey);
  if (!absolutePath.startsWith(uploadRoot + path.sep)) {
    throw new Error(`Storage key escapes upload directory: ${storageKey}`);
  }
  return absolutePath;
}

export async function deleteStoredFile(storageKey: string): Promise<void> {
  try {
    await fs.unlink(resolveStoragePath(storageKey));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
      throw err;
  }
}

export async function deleteUserDirectory(userId: string): Promise<void> {
  await fs.rm(resolveStoragePath(userId), { recursive: true, force: true });
}
