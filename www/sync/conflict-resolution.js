export function shouldAcceptRemote(local, remote) {
  if (!local) return true;
  if (!remote?._syncedAt) return false;
  return remote._syncedAt > (local._syncedAt || '');
}
