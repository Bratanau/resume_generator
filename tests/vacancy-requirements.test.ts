import assert from 'node:assert/strict';
import test from 'node:test';
import { removeProtectedCandidateCriteria } from '../server/hiring/candidate-criteria.ts';
import { heuristicRequirement, normalizeRequirementList, normalizeVacancyRequirements, vacancyRequirementsPrompt } from '../server/hiring/vacancy-requirements.ts';

test('normalizes Cyrillic ROS2 spelling and Russian number words', () => {
  const requirement = heuristicRequirement('Знание РОС2 не менее пяти лет');
  assert.equal(requirement.technology, 'ROS 2');
  assert.equal(requirement.minimumYears, 5);
  assert.equal(requirement.normalizedText, 'ROS 2 — от 5 лет');
  assert.match(requirement.question, /ROS 2/u);
  assert.equal(requirement.needsReview, false);
});

test('normalizes Lua and spoken C++ with experience duration', () => {
  const lua = heuristicRequirement('Опыт программирования на языке Lua');
  const cpp = heuristicRequirement('Опыт Си плюс плюс 6 лет');
  assert.equal(lua.technology, 'Lua');
  assert.match(lua.question, /Lua/u);
  assert.equal(cpp.technology, 'C++');
  assert.equal(cpp.minimumYears, 6);
  assert.match(cpp.question, /C\+\+/u);
  assert.equal(cpp.needsReview, false);
});

test('uses validated model output while preserving the original criterion', () => {
  const result = normalizeRequirementList(
    ['Опыт с ROS2 — от 5 лет'],
    [{ criterionIndex: 0, technology: 'ROS 2', minimumYears: 5, question: 'Подтвердите опыт.', needsReview: false }],
  );
  assert.deepEqual(result[0], {
    sourceText: 'Опыт с ROS2 — от 5 лет',
    normalizedText: 'ROS 2 — от 5 лет',
    technology: 'ROS 2',
    minimumYears: 5,
    question: 'Подтвердите опыт.',
    needsReview: false,
  });
});

test('deduplicates AI-normalized requirements and separates preferred criteria', () => {
  const prompt = vacancyRequirementsPrompt(
    'Инженер',
    'Требуется опыт работы с ROS2. Будет плюсом знание Python.',
    ['Знание РОС2 пять лет', 'Опыт ROS2 от 5 лет'],
    ['Python'],
  );
  assert.match(prompt, /Описание:/u);
  const result = normalizeVacancyRequirements(
    ['Знание РОС2 пять лет', 'Опыт ROS2 от 5 лет'],
    ['Python'],
    {
      required: [
        { sourceText: 'Знание РОС2 пять лет', normalizedText: 'ROS 2 — от 5 лет', technology: 'ROS 2', minimumYears: 5, needsReview: false },
        { sourceText: 'Опыт ROS2 от 5 лет', normalizedText: 'ROS 2 — от 5 лет', technology: 'ROS 2', minimumYears: 5, needsReview: false },
        { sourceText: 'Опыт программирования', normalizedText: 'Python', technology: 'Python', minimumYears: null, needsReview: false },
      ],
      preferred: ['Python', 'Опыт с Gazebo'],
    },
  );
  assert.deepEqual(result.requiredCriteria, ['ROS 2 — от 5 лет', 'Python']);
  assert.deepEqual(result.preferredCriteria, ['Опыт с Gazebo']);
  assert.equal(result.structuredRequirements.length, 2);
  assert.equal(result.assisted, true);
});

test('flags ambiguous machine-readable requirements for recruiter review', () => {
  const requirement = heuristicRequirement('Умение работать в команде');
  assert.equal(requirement.minimumYears, null);
  assert.equal(requirement.needsReview, true);
});

test('removes all protected-personal criteria while preserving technical requirements', () => {
  const result = removeProtectedCandidateCriteria(
    'Знание ROS2\nОтбор по расе, возрасту, полу или религии\nОпыт программирования на Lua',
  );
  assert.equal(result.removedCount, 1);
  assert.equal(result.value, 'Знание ROS2\nОпыт программирования на Lua');
});
