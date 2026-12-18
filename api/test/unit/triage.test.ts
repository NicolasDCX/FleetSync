import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeTriager, RuleBasedTriager } from '../../src/modules/incidents/triage.js';

describe('tri des sinistres par règles', () => {
  const rules = new RuleBasedTriager();

  it.each([
    ['Accrochage avec un camion au rond-point, pare-choc avant enfoncé.', 'accident', 'moyenne'],
    ['Impact sur le pare-brise côté conducteur après un gravillon.', 'bris_de_glace', 'moyenne'],
    ['Crevaison du pneu arrière droit sur l’autoroute.', 'pneumatique', 'moyenne'],
    ['Le véhicule ne démarre plus ce matin, voyant batterie allumé.', 'panne', 'elevee'],
    ['Vitre cassée et ordinateur volé dans le véhicule pendant la nuit.', 'vol_vandalisme', 'moyenne'],
    ['Petite tache sur le siège passager à nettoyer.', 'autre', 'faible'],
  ])('« %s » → %s / %s', async (description, category, severity) => {
    const result = await rules.triage(description);
    expect(result).toMatchObject({ category, severity, source: 'regles' });
  });

  it('ne confond pas « volant » avec un vol', async () => {
    const result = await rules.triage('Le volant vibre fortement au-delà de 90 km/h depuis hier.');
    expect(result.category).not.toBe('vol_vandalisme');
  });

  it('classe en gravité élevée quand une personne est blessée', async () => {
    const result = await rules.triage('Collision avec un cycliste, il a été emmené aux urgences par les pompiers.');
    expect(result).toMatchObject({ category: 'accident', severity: 'elevee' });
  });
});

/** Client Anthropic simulé : seule la méthode utilisée par le tri est fournie. */
function clientReturning(parse: () => Promise<unknown>) {
  return { beta: { messages: { parse: vi.fn(parse) } } } as unknown as Anthropic;
}

describe('tri des sinistres par Claude', () => {
  const logger = { warn: vi.fn() };
  const description = 'Choc arrière à un feu rouge, le coffre ne ferme plus, le véhicule roule.';

  it('utilise la réponse structurée du modèle', async () => {
    const client = clientReturning(async () => ({
      stop_reason: 'end_turn',
      parsed_output: {
        category: 'accident',
        severity: 'moyenne',
        vehicle_immobilized: false,
        summary: 'Choc arrière à un feu, coffre endommagé, véhicule utilisable.',
      },
    }));
    const triager = new ClaudeTriager(client, 'claude-opus-5-5', new RuleBasedTriager(), logger);

    const result = await triager.triage(description);

    expect(result).toEqual({
      category: 'accident',
      severity: 'moyenne',
      vehicle_immobilized: false,
      summary: 'Choc arrière à un feu, coffre endommagé, véhicule utilisable.',
      source: 'ia',
    });
    const request = vi.mocked(client.beta.messages.parse).mock.calls[0]![0];
    // Seule la déclaration est envoyée, encadrée comme une donnée.
    expect(request.messages).toEqual([{ role: 'user', content: `<declaration>\n${description}\n</declaration>` }]);
    expect(request.model).toBe('claude-opus-5-5');
  });

  it('se replie sur les règles si le modèle décline', async () => {
    const client = clientReturning(async () => ({ stop_reason: 'refusal', parsed_output: null }));
    const result = await new ClaudeTriager(client, 'claude-opus-5-5', new RuleBasedTriager(), logger).triage(description);
    expect(result).toMatchObject({ source: 'regles', category: 'accident' });
  });

  it('se replie sur les règles si l’API est indisponible', async () => {
    const client = clientReturning(async () => {
      throw new Anthropic.APIConnectionError({ message: 'réseau coupé' });
    });
    const result = await new ClaudeTriager(client, 'claude-opus-5-5', new RuleBasedTriager(), logger).triage(description);
    expect(result.source).toBe('regles');
    expect(logger.warn).toHaveBeenCalled();
  });
});
