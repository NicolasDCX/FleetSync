import { describe, expect, it } from 'vitest';
import { describeAnomalyDetails, dueLabel, dueTone, formatDate, normalizePlate } from '../src/lib/format';
import { toDateTimeLocal, validateIncident, validateMileage } from '../src/lib/validation';

// Intl écrit « 2 100 » avec une espace fine insécable : on la remplace pour comparer du texte lisible.
const plain = (text: string | null) => text?.replace(/\s/g, ' ') ?? null;

describe('formatage', () => {
  it.each([
    [-3, 'En retard de 3 jours', 'danger'],
    [-1, 'En retard d’un jour', 'danger'],
    [0, 'Aujourd’hui', 'warning'],
    [1, 'Demain', 'warning'],
    [12, 'Dans 12 jours', 'warning'],
    [40, 'Dans 40 jours', 'neutral'],
  ] as const)('échéance à J%s → « %s »', (days, label, tone) => {
    expect(dueLabel(days)).toBe(label);
    expect(dueTone(days)).toBe(tone);
  });

  it('lit une date seule en heure locale (pas de décalage de jour)', () => {
    expect(formatDate('2026-12-28')).toBe('28 déc. 2026');
  });

  it.each([
    ['gh482kl', 'GH-482-KL'],
    ['GH 482 KL', 'GH-482-KL'],
    ['ww-123-ab', 'WW-123-AB'],
    ['1234 AB 76', '1234 AB 76'],
  ])('normalise la plaque « %s »', (input, expected) => {
    expect(normalizePlate(input)).toBe(expected);
  });

  it('rédige les détails d’une anomalie', () => {
    expect(plain(describeAnomalyDetails({ seuil: 12, periode: '2026-11', litres: 330, litresAux100: 15.7, kmParcourus: 2100 }))).toBe(
      '330 L achetés · 2 100 km parcourus · 15,7 L/100 km · seuil 12 L/100 km',
    );
  });
});

describe('validation du kilométrage', () => {
  it.each([
    ['', 'Indiquez le kilométrage'],
    ['48 5OO', 'que des chiffres'],
    ['47000', 'inférieur au dernier relevé (48 000 km)'],
    ['480000', 'vérifiez la saisie'],
  ])('refuse « %s »', (input, message) => {
    expect(plain(validateMileage(input, 48_000))).toContain(message);
  });

  it.each(['48000', '48 750', '48.750', '58000'])('accepte « %s »', (input) => {
    expect(validateMileage(input, 48_000)).toBeNull();
  });
});

describe('validation d’une déclaration de sinistre', () => {
  const now = new Date('2026-12-18T10:00:00');

  it('exige une description suffisante et une date passée', () => {
    expect(validateIncident('2026-12-19T09:00', 'Rayure', now)).toEqual({
      occurredAt: 'La date ne peut pas être dans le futur.',
      description: 'Décrivez ce qui s’est passé (10 caractères minimum).',
    });
  });

  it('accepte une déclaration complète', () => {
    expect(validateIncident('2026-12-18T08:30', 'Rétroviseur arraché par un camion.', now)).toEqual({});
  });

  it('formate une date pour un champ datetime-local', () => {
    expect(toDateTimeLocal(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05T07:03');
  });
});
