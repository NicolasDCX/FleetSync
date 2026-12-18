import { shallowRef, watch, type WatchSource } from 'vue';

/**
 * Chargement d'une ressource avec ses trois états (en cours, erreur, données).
 * Si une source change (filtres, identifiant), on recharge ; une réponse arrivée trop tard est ignorée.
 */
export function useAsync<T>(load: () => Promise<T>, sources: WatchSource[] = []) {
  const data = shallowRef<T | null>(null);
  const error = shallowRef<string | null>(null);
  const loading = shallowRef(false);
  let requestId = 0;

  async function reload() {
    const id = ++requestId;
    loading.value = true;
    error.value = null;
    try {
      const result = await load();
      if (id === requestId) data.value = result;
    } catch (err) {
      if (id === requestId) error.value = err instanceof Error ? err.message : String(err);
    } finally {
      if (id === requestId) loading.value = false;
    }
  }

  if (sources.length) watch(sources, reload, { immediate: true });
  else void reload();

  return { data, error, loading, reload };
}
