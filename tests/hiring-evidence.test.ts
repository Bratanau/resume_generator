import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClarificationQuestion, findVerifiedEvidence } from '../server/hiring/hiring-evidence.ts';

test('finds an exact passage with normalized whitespace', () => {
  assert.equal(findVerifiedEvidence(['В команде\nразрабатывал компоненты React.'], 'разрабатывал компоненты React'), 'разрабатывал компоненты React');
});

test('rejects a partial, mismatched or isolated quote', () => {
  const sources = ['Я 15 лет работал с Java. У меня нет опыта работы с React.'];
  assert.equal(findVerifiedEvidence(sources, '5 лет работал с Java'), null);
  assert.equal(findVerifiedEvidence(sources, '15 лет работал с React'), null);
  assert.equal(findVerifiedEvidence(sources, 'React'), null);
  assert.equal(findVerifiedEvidence(sources, 'У меня нет опыта работы с React'), 'У меня нет опыта работы с React');
});

test('does not join separate answers to find a quotation', () => {
  assert.equal(findVerifiedEvidence(['Разрабатывал интерфейсы.', 'Внедрил React и TypeScript.'], 'интерфейсы. Внедрил React'), null);
});

test('builds a clarification question when the model omits one', () => {
  assert.match(buildClarificationQuestion('знание ROS2'), /знание ROS2/);
});
