import assert from 'node:assert/strict';
import test from 'node:test';
import { heuristicRequirement, normalizeRequirementList } from '../vacancy-requirements.ts';

test('normalizes Cyrillic ROS2 spelling and Russian number words', () => {
  const requirement = heuristicRequirement('Знание РОС2 не менее пяти лет');
  assert.equal(requirement.technology, 'ROS 2');
  assert.equal(requirement.minimumYears, 5);
  assert.match(requirement.question, /ROS 2/u);
  assert.equal(requirement.needsReview, false);
});

test('uses validated model output while preserving the original criterion', () => {
  const result = normalizeRequirementList(
    ['Опыт с ROS2 — от 5 лет'],
    [{ criterionIndex: 0, technology: 'ROS 2', minimumYears: 5, question: 'Подтвердите опыт.', needsReview: false }],
  );
  assert.deepEqual(result[0], {
    sourceText: 'Опыт с ROS2 — от 5 лет',
    technology: 'ROS 2',
    minimumYears: 5,
    question: 'Подтвердите опыт.',
    needsReview: false,
  });
});

test('flags ambiguous machine-readable requirements for recruiter review', () => {
  const requirement = heuristicRequirement('Умение работать в команде');
  assert.equal(requirement.minimumYears, null);
  assert.equal(requirement.needsReview, true);
});
