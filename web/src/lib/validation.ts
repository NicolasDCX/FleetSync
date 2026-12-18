/** Mêmes règles que l'API (MAX_MILEAGE_JUMP_KM côté serveur) : l'erreur s'affiche avant l'envoi. */
export const MAX_MILEAGE_JUMP_KM = 10_000;

export function validateMileage(input: string, currentKm: number): string | null {
  const text = input.replace(/[\s\u202f.]/g, '');
  if (!text) return 'Indiquez le kilométrage affiché au compteur.';
  if (!/^\d+$/.test(text)) return 'Le kilométrage ne contient que des chiffres.';
  const km = Number(text);
  if (km < currentKm) return `Le compteur ne peut pas être inférieur au dernier relevé (${currentKm.toLocaleString('fr-FR')} km).`;
  if (km - currentKm > MAX_MILEAGE_JUMP_KM) {
    return `C’est ${(km - currentKm).toLocaleString('fr-FR')} km de plus que le dernier relevé : vérifiez la saisie.`;
  }
  return null;
}

export const parseMileage = (input: string) => Number(input.replace(/[\s\u202f.]/g, ''));

export const MIN_DESCRIPTION_LENGTH = 10;

export function validateIncident(occurredAt: string, description: string, now = new Date()): Record<string, string> {
  const errors: Record<string, string> = {};
  const date = new Date(occurredAt);
  if (!occurredAt || Number.isNaN(date.getTime())) errors.occurredAt = 'Indiquez la date et l’heure du sinistre.';
  else if (date.getTime() > now.getTime() + 5 * 60_000) errors.occurredAt = 'La date ne peut pas être dans le futur.';
  if (description.trim().length < MIN_DESCRIPTION_LENGTH) {
    errors.description = `Décrivez ce qui s’est passé (${MIN_DESCRIPTION_LENGTH} caractères minimum).`;
  }
  return errors;
}

/** Valeur d'un champ datetime-local (heure locale, sans fuseau) pour une date donnée. */
export function toDateTimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
