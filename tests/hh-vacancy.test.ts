import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchHHVacancy, hhVacancyId, mapHHVacancy } from '../server/hiring/hh-vacancy.ts';
import { displayText } from '../src/utils/displayText.ts';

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

test('decodes quoted HH titles and preserves unknown entities instead of showing HTML references', () => {
  const vacancy = mapHHVacancy({
    name: 'Инструктор &quot;Центра беспилотных систем&quot; &#xD800;',
    description: 'Требования: &unknown;',
    key_skills: [],
  });
  assert.equal(vacancy.title, 'Инструктор "Центра беспилотных систем" �');
  assert(vacancy.description.includes('&unknown;'));
});

test('sends an identifiable HH user agent and explains API access denial', async () => {
  await assert.rejects(fetchHHVacancy('123456789', 'CVision/1.0 (developer@example.test)', async (input, init) => {
    assert.equal(String(input), 'https://api.hh.ru/vacancies/123456789');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('User-Agent'), 'CVision/1.0 (developer@example.test)');
    assert.equal(headers.get('X-Api-Version'), '2');
    return new Response('', { status: 403 });
  }), /HH_USER_AGENT/u);
});

test('falls back to the public vacancy page when HH API is blocked', async () => {
  const posting = {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: 'Инженер ROS',
    description: '<h2>Требования:</h2><ul><li>Опыт с ROS2 не менее пяти лет</li></ul>',
    hiringOrganization: { '@type': 'Organization', name: 'Робо-компания', url: 'https://company.example' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'Москва' } },
    employmentType: 'FULL_TIME',
  };
  let call = 0;
  const value = await fetchHHVacancy('123456789', 'CVision/1.0 (developer@example.test)', async (input, init) => {
    call++;
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('User-Agent'), 'CVision/1.0 (developer@example.test)');
    if (call === 1) {
      assert.equal(String(input), 'https://api.hh.ru/vacancies/123456789');
      return new Response('', { status: 403 });
    }
    assert.equal(String(input), 'https://hh.ru/vacancy/123456789');
    return new Response(`<script type="application/ld+json">${JSON.stringify(posting)}</script>`, {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    });
  });
  const vacancy = mapHHVacancy(value);
  assert.equal(call, 2);
  assert.equal(vacancy.title, 'Инженер ROS');
  assert.equal(vacancy.companyName, 'Робо-компания');
  assert.equal(vacancy.location, 'Москва');
  assert(vacancy.requiredCriteria.some(requirement => /ROS2/u.test(requirement)));
});

test('decodes escaped vacancy title entities for safe text rendering', () => {
  assert.equal(displayText('Инструктор &amp;quot;Центра&amp;quot;'), 'Инструктор "Центра"');
  assert.equal(displayText('&lt;script&gt;'), '<script>');
});
