import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

const uploadRoot = path.resolve(env.UPLOAD_DIR);

export function resolveStoragePath(storageKey: string): string {
  const absolutePath = path.resolve(uploadRoot, storageKey);
  if (!absolutePath.startsWith(uploadRoot + path.sep)) {
    throw new Error(`Storage key escapes upload directory: ${storageKey}`);
  }
  return absolutePath;
}

export async function saveFile(
  userId: string,
  documentId: string,
  extension: string,
  contents: Buffer,
): Promise<{ storageKey: string; sha256: string }> {
  const storageKey = path.posix.join(userId, `${documentId}${extension}`);
  const absolutePath = resolveStoragePath(storageKey);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, contents, { flag: 'wx' });
  return { storageKey, sha256: createHash('sha256').update(contents).digest('hex') };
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
