import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import IncidentForm from '../src/components/IncidentForm.vue';
import MileageForm from '../src/components/MileageForm.vue';
import { ApiError } from '../src/lib/api';

// Le client d'API est remplacé : ces tests portent sur le comportement des formulaires.
const post = vi.fn();
vi.mock('../src/lib/session', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));

// Accolades nécessaires : une fonction renvoyée par beforeEach serait appelée par Vitest comme nettoyage.
beforeEach(() => {
  post.mockReset();
});

describe('formulaire de relevé kilométrique', () => {
  it('bloque une saisie inférieure au compteur sans appeler l’API', async () => {
    const wrapper = mount(MileageForm, { props: { currentKm: 48_000 } });
    await wrapper.find('input').setValue('4800');
    await wrapper.find('form').trigger('submit');

    expect(wrapper.find('[role="alert"]').text()).toContain('inférieur au dernier relevé');
    expect(wrapper.find('input').attributes('aria-invalid')).toBe('true');
    expect(post).not.toHaveBeenCalled();
  });

  it('envoie le relevé, vide le champ et prévient la page', async () => {
    post.mockResolvedValue({ id: 1 });
    const wrapper = mount(MileageForm, { props: { currentKm: 48_000 } });
    await wrapper.find('input').setValue('48 750');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(post).toHaveBeenCalledWith('/api/me/mileage', { readingKm: 48_750 });
    expect(wrapper.emitted('saved')).toEqual([[48_750]]);
    expect((wrapper.find('input').element as HTMLInputElement).value).toBe('');
  });

  it('affiche le refus du serveur', async () => {
    post.mockImplementation(async () => {
      throw new ApiError(422, 'Aucun véhicule ne vous est attribué.');
    });
    const wrapper = mount(MileageForm, { props: { currentKm: 48_000 } });
    await wrapper.find('input').setValue('48100');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(wrapper.find('[role="alert"]').text()).toBe('Aucun véhicule ne vous est attribué.');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });
});

describe('formulaire de déclaration de sinistre', () => {
  it('signale une description trop courte', async () => {
    const wrapper = mount(IncidentForm);
    await wrapper.find('textarea').setValue('Choc');
    await wrapper.find('form').trigger('submit');

    expect(wrapper.text()).toContain('10 caractères minimum');
    expect(post).not.toHaveBeenCalled();
  });

  it('envoie la date en ISO 8601 et la description nettoyée', async () => {
    const incident = { id: 'i1', status: 'new' };
    post.mockResolvedValue(incident);
    const wrapper = mount(IncidentForm);
    await wrapper.find('input').setValue('2026-12-18T08:30');
    await wrapper.find('textarea').setValue('  Rétroviseur arraché par un camion sur le parking.  ');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(post).toHaveBeenCalledWith('/api/me/incidents', {
      occurredAt: new Date('2026-12-18T08:30').toISOString(),
      description: 'Rétroviseur arraché par un camion sur le parking.',
    });
    expect(wrapper.emitted('saved')).toEqual([[incident]]);
  });
});
