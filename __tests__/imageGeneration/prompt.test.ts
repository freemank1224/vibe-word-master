import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt } from '../../supabase/functions/image-generate/prompt.ts';

test('image prompts require plain surfaces and exclude environmental lettering across the scene', () => {
  const prompt = buildPrompt('snowfall', 'n.');

  assert.match(prompt, /plain, completely blank surfaces/);
  assert.match(prompt, /blackboards/);
  assert.match(prompt, /snow, sand, pavement/);
  assert.match(prompt, /entire image free of writing in any script/);
  assert.match(prompt, /no words, letters, numbers/);
  assert.match(prompt, /pretend lettering/);
  assert.equal(prompt.match(/snowfall/g)?.length, 1);
  assert.match(prompt, /Concept reference for interpretation only .*: "snowfall"$/);
});

test('image prompts select one depiction strategy without unrelated example words', () => {
  assert.match(buildPrompt('light', 'adj.'), /property obvious with a visual contrast/);
  assert.match(buildPrompt('light', 'n.'), /Center a recognizable instance/);
  assert.match(buildPrompt('light', 'vt.'), /Freeze the action in progress/);
  assert.doesNotMatch(buildPrompt('light', 'v.'), /visual contrast|Center a recognizable instance/);
  assert.match(buildPrompt('light', 'unknown'), /most recognizable visual interpretation/);
  assert.match(buildPrompt('give up'), /overall meaning of the expression/);
});

test('multiword references with punctuation stay on one quoted line', () => {
  const prompt = buildPrompt('  look\n up\t"well-being"  ');

  assert.equal(prompt.split('\n').length, 5);
  assert.ok(prompt.endsWith(JSON.stringify('look up "well-being"')));
});
