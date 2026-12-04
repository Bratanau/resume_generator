import assert from 'node:assert/strict';
import test from 'node:test';
import { hhVacancyId, mapHHVacancy } from '../hh-vacancy.ts';

test('accepts public HH vacancy links only', () => {
  assert.equal(hhVacancyId('https://hh.ru/vacancy/123456789'), '123456789');
  assert.equal(hhVacancyId('https://spb.hh.ru/vacancy/frontend-123456789?from=share'), '123456789');
  assert.equal(hhVacancyId('https://evilhh.ru/vacancy/123456789'), null);
  assert.equal(hhVacancyId('https://hh.ru/employer/123456789'), null);
  assert.equal(hhVacancyId('http://hh.ru/vacancy/123456789'), null);
});

test('maps HH vacancy fields, skills, experience, salary and sections to editor values', () => {
  const vacancy = mapHHVacancy({
    name: 'Инженер ROS2',
    description: '<p>Разработка ПО.</p><h3>Требования:</h3><ul><li>Опыт с ROS2</li><li>Работа с Linux</li></ul><h3>Будет плюсом:</h3><ul><li>Gazebo</li></ul><h3>Условия:</h3><p>Удалённая работа</p><script>alert(1)</script>',
    employer: { name: 'Компания', site_url: 'https://company.example' },
    area: { name: 'Москва' },
    employment: { name: 'Полная занятость' },
    experience: { name: 'От 3 до 6 лет' },
    salary: { from: 150000, to: 200000, currency: 'RUR' },
    key_skills: [{ name: 'ROS2' }, { name: 'Linux' }],
  });
  assert.equal(vacancy.title, 'Инженер ROS2');
  assert.equal(vacancy.companyWebsite, 'https://company.example/');
  assert.equal(vacancy.location, 'Москва');
  assert.equal(vacancy.employmentType, 'Полная занятость');
  assert.match(vacancy.salaryRange, /150\s*000–200\s*000 RUR/u);
  assert.deepEqual(vacancy.requiredCriteria, ['Опыт с ROS2', 'Работа с Linux', 'ROS2', 'Linux', 'Опыт работы: От 3 до 6 лет']);
  assert.deepEqual(vacancy.preferredCriteria, ['Gazebo']);
  assert(!vacancy.description.includes('alert'));
});
