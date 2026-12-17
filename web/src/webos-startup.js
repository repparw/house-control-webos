/**
 * Start saved credential decryption in parallel with app boot so Keymanager3 IPC
 * overlaps with initial /api/home loading and synchronous 3D scene setup.
 *
 * @template T
 * @param {{
 *   boot: () => Promise<void>,
 *   loadCredentials: () => Promise<T | null>,
 *   hasConfig: () => boolean,
 *   connect: (saved: T) => Promise<unknown>,
 *   onError: () => void,
 * }} options
 * @returns {Promise<boolean>}
 */
export async function restoreSavedConnection({ boot, loadCredentials, hasConfig, connect, onError }) {
  let loadPromise;
  try {
    loadPromise = Promise.resolve(loadCredentials());
  } catch (error) {
    loadPromise = Promise.reject(error);
  }
  const savedCredentials = loadPromise.then(
    saved => ({ saved, error: null }),
    error => ({ saved: null, error }),
  );
  await boot();
  if (!hasConfig()) return false;
  try {
    const { saved, error } = await savedCredentials;
    if (error) throw error;
    if (saved) {
      await connect(saved);
      return true;
    }
  } catch {
    onError();
  }
  return false;
}
