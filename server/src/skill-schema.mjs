// Per-profession skill layouts, shared with the browser build and snapshot generator.
// The JSON file is the single source of truth for column order, labels and roles.
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('../../src/skill-schema.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));

export const SKILL_SCHEMA = schema;
export const SKILL_PROFESSIONS = schema.professions;
const byCode = new Map(SKILL_PROFESSIONS.map(profession => [profession.code, profession]));
const byName = new Map(SKILL_PROFESSIONS.map(profession => [profession.name, profession]));

/** Look up a profession layout by code (preferred) or Chinese profession name. */
export function getSkillProfession(codeOrName) {
  if (typeof codeOrName !== 'string' || !codeOrName) return null;
  return byCode.get(codeOrName) || byName.get(codeOrName) || null;
}

export function skillTypeFor(code) {
  const profession = getSkillProfession(code);
  return profession ? profession.skillType : '';
}

/** Keep only the columns defined for this profession, in canonical order, as trimmed strings. */
export function normalizeSkillFields(code, source) {
  const profession = getSkillProfession(code);
  if (!profession) return null;
  const src = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const fields = {};
  for (const field of profession.fields) {
    const value = src[field.key];
    fields[field.key] = value === null || value === undefined ? '' : String(value).trim();
  }
  return fields;
}

/** A stable text projection of structured fields, useful for plugin search/preview. */
export function skillFieldsToText(skill) {
  if (!skill || !skill.fields) return '';
  return Object.values(skill.fields).filter(value => typeof value === 'string' && value.trim()).join('\n');
}
