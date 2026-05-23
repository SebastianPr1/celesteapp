#!/usr/bin/env node
// Generate the trivia bank locally via GPT-4o.
// Requires: Node 18+ (for global fetch), OPENAI_API_KEY in .env

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// tiny .env loader (no deps)
function loadEnv() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return;
  const src = fs.readFileSync(envPath, 'utf8');
  for (const line of src.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/i);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(m[1] in process.env)) process.env[m[1]] = val;
  }
}
loadEnv();

const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) {
  console.error('Missing OPENAI_API_KEY. Add it to .env and rerun.');
  process.exit(1);
}

const CATEGORIES = [
  {
    key: 'general', emoji: '🌍', name: 'Cultura General',
    topic: 'cultura general mundial: geografía (países, capitales, océanos, continentes), naturaleza y animales, ciencia básica, cuerpo humano, records mundiales, datos curiosos. Apropiado para una niña de 13 años.'
  },
  {
    key: 'colombia', emoji: '🇨🇴', name: 'Colombia',
    topic: 'Colombia: geografía (departamentos, ríos, cerros, ciudades), cultura, comida típica (ajiaco, bandeja paisa, arepa), historia (independencia 1810, Simón Bolívar), bandera y símbolos, fauna, personajes famosos (García Márquez, Shakira). Bogotá (Monserrate, cerros orientales). Apropiado para una niña de 13 años que vive en Bogotá.'
  },
  {
    key: 'sabrina', emoji: '🎵', name: 'Sabrina Carpenter',
    topic: 'Sabrina Carpenter (cantante pop estadounidense, 1999): canciones y álbumes (Short n Sweet, Espresso, Please Please Please, Taste, Feather, Nonsense, Bed Chem), series de Disney Channel (Girl Meets World), giras (Short n Sweet Tour 2024), colaboraciones, biografía, estilo musical.'
  },
  {
    key: 'matematicas', emoji: '🔢', name: 'Matemáticas',
    topic: 'matemáticas para 7mo-8vo grado: aritmética mental (multiplicación, división), porcentajes, fracciones, decimales, potencias y raíces cuadradas, geometría básica (lados de polígonos, ángulos de triángulos y cuadriláteros, perímetros, áreas), unidades de medida (mm, cm, m, km, litros, gramos), álgebra sencilla.'
  },
  {
    key: 'historia', emoji: '📜', name: 'Historia',
    topic: 'historia mundial y latinoamericana: descubrimiento de América (1492, Cristóbal Colón), civilizaciones precolombinas (inca, azteca, maya, Machu Picchu), independencia de Colombia (1810, Simón Bolívar, Santander), personajes históricos (Napoleón, Julio César, Einstein), arte (Da Vinci, Miguel Ángel, Mona Lisa), grandes eventos, pirámides de Egipto, Segunda Guerra Mundial (nivel básico).'
  }
];

const QUESTIONS_PER_CAT = 30;
const MODEL = 'gpt-4o';

async function callOpenAI(prompt) {
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: 'Eres un generador de preguntas de trivia en español para una niña de 13 años en Bogotá, Colombia. Siempre respondes en JSON válido.' },
        { role: 'user', content: prompt }
      ],
      temperature: 0.9,
      response_format: { type: 'json_object' }
    })
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`OpenAI ${resp.status}: ${body.slice(0, 500)}`);
  }
  const data = await resp.json();
  return data.choices[0].message.content;
}

function extractQuestionsArray(parsed) {
  if (Array.isArray(parsed)) return parsed;
  for (const k of Object.keys(parsed)) {
    if (Array.isArray(parsed[k])) return parsed[k];
  }
  return [];
}

function validateQuestion(q) {
  if (!q || typeof q !== 'object') return null;
  const text = q.q || q.pregunta || q.question;
  const correct = q.correct || q.correcta || q.answer;
  const options = q.options || q.opciones || q.answers;
  if (typeof text !== 'string' || text.length < 5) return null;
  if (typeof correct !== 'string') return null;
  if (!Array.isArray(options) || options.length !== 4) return null;
  const opts = options.map(o => String(o));
  if (!opts.includes(String(correct))) return null;
  return { q: text, correct: String(correct), options: opts };
}

async function generateCategory(cat) {
  const prompt = `Genera exactamente ${QUESTIONS_PER_CAT} preguntas de trivia sobre: ${cat.topic}

Requisitos:
- Español claro, sin tecnicismos, nivel apropiado para una niña de 13 años.
- Cada pregunta debe tener EXACTAMENTE 4 opciones de respuesta (strings cortos de 1 a 4 palabras cuando sea posible).
- Solo UNA opción es correcta, sin ambigüedad.
- La opción correcta DEBE aparecer en el array "options" (con el texto idéntico al campo "correct").
- Preguntas variadas — no repitas el mismo dato.
- Evita fechas exactas poco conocidas y preguntas de opinión.

Responde ÚNICAMENTE con este objeto JSON:
{"questions": [
  {"q": "texto de la pregunta", "correct": "Opción correcta", "options": ["Opción correcta","Distractor 1","Distractor 2","Distractor 3"]}
]}`;

  process.stdout.write(`  [${cat.key}] calling GPT-4o…`);
  const raw = await callOpenAI(prompt);
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) {
    throw new Error(`invalid JSON for ${cat.key}: ${raw.slice(0, 200)}`);
  }
  const arr = extractQuestionsArray(parsed);
  const valid = arr.map(validateQuestion).filter(Boolean);
  process.stdout.write(` ${valid.length}/${arr.length} valid\n`);
  if (valid.length < 10) {
    throw new Error(`too few valid questions for ${cat.key}: got ${valid.length}`);
  }
  return valid;
}

async function main() {
  const out = {};
  for (const cat of CATEGORIES) {
    const questions = await generateCategory(cat);
    out[cat.key] = { emoji: cat.emoji, name: cat.name, questions };
  }

  const header = `// Auto-generated by scripts/generate-trivia.mjs at ${new Date().toISOString()}\n// Do not edit by hand. Regenerate with: npm run gen\n`;
  const body = `window.TRIVIA_BANK = ${JSON.stringify(out, null, 2)};\n`;
  const outPath = path.join(root, 'trivia.js');
  fs.writeFileSync(outPath, header + body);
  const total = Object.values(out).reduce((s, c) => s + c.questions.length, 0);
  console.log(`\n✓ Wrote ${outPath} (${total} questions, ${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);
}

main().catch(e => { console.error('\n✗', e.message); process.exit(1); });
