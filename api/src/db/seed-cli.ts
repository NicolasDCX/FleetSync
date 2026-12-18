import { loadConfig } from '../config.js';
import { createPool } from './pool.js';
import { isEmpty, seedDemoData } from './seed.js';

// `--if-empty` : ne charge la démo que sur une base vide (utilisé au démarrage du conteneur).
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
try {
  if (process.argv.includes('--if-empty') && !(await isEmpty(pool))) {
    console.log('Données déjà présentes : chargement de la démo ignoré.');
  } else {
    await seedDemoData(pool);
    console.log('Données de démonstration chargées.');
  }
} finally {
  await pool.end();
}
