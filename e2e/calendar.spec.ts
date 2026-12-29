import { _electron, type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { addDays, dayOf, firstDayOfWeek, formatDay, startOfWeek } from '../src/shared/dates';

let base: string;
let app: ElectronApplication;
let page: Page;

const today = dayOf(new Date());
/** Another day of this week, so that it shows in both views. */
let other: string;

const file = (rel: string) => path.join(base, 'notes', rel);
const disk = (rel: string) => fs.readFile(file(rel), 'utf8').catch(() => null);
const long = (day: string) => formatDay(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const cell = (day: string) => page.locator('.day').and(page.getByLabel(long(day), { exact: true }));
const hours = (day: string) => page.getByLabel(`${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}, by hour`);
const allDay = (day: string) => page.getByLabel(`${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}, all day`);
const entry = (title: string) => page.locator('.entry', { hasText: title });
const dialog = () => page.getByRole('dialog');
const field = (name: string) => dialog().getByLabel(name, { exact: true });
const button = (name: string) => page.locator('.calendar').getByRole('button', { name, exact: true });
const command = (name: string) =>
  app.evaluate(({ BrowserWindow }, command) => BrowserWindow.getAllWindows()[0].webContents.send('event', { type: 'command', command }), name);

async function start() {
  app = await _electron.launch({ args: ['.', '--no-sandbox', `--user-data-dir=${base}/settings`], colorScheme: null });
  page = await app.firstWindow();
  page.on('pageerror', (error) => console.error('page error:', error));
  await expect(page.locator('.sidebar .row', { hasText: 'Home' })).toBeVisible();
}
async function openCalendar() {
  await page.locator('.sidebar').getByRole('button', { name: 'Calendar', exact: true }).click();
  await expect(cell(today)).toBeVisible();
}
/** Drags by hand, because the page only learns about a drag from real drag events. */
async function drag(what: Locator, to: Locator, targetPosition: { x: number; y: number }) {
  await what.dragTo(to, { targetPosition, sourcePosition: { x: 20, y: 6 } });
}

test.beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'notes-calendar-')));
  await fs.mkdir(file(''), { recursive: true });
  await fs.mkdir(path.join(base, 'settings'));
  await fs.writeFile(path.join(base, 'settings/settings.json'), JSON.stringify({ folder: file('').replace(/\/$/, '') }));
  await fs.writeFile(file('Home.md'), 'See [[Dentist]] about #health/teeth\n');
  await start();
  const first = startOfWeek(today, firstDayOfWeek(await page.evaluate(() => navigator.language)));
  other = first === today ? addDays(today, 1) : first;
});
test.afterEach(async () => {
  await app.close().catch(() => undefined);
  await fs.rm(base, { recursive: true, force: true });
});

test('add an event with a time, place and tags, and find it after a restart', async () => {
  await openCalendar();
  await cell(today).click();
  await expect(field('Title')).toBeFocused();
  await page.keyboard.type('Dentist');
  await expect(field('Date')).toHaveValue(today);
  await field('Start').fill('10:00');
  await field('End').fill('11:30');
  await field('Location').fill('Main street 4');
  // A tag from an ordinary note is suggested.
  await field('Tags').click();
  await page.keyboard.type('#tee');
  await expect(page.getByRole('option', { name: '#health/teeth' })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('private');
  await expect(field('Tags')).toHaveValue('#health/teeth private');
  await page.screenshot({ path: '/tmp/calendar-dialog.png' });
  await page.keyboard.press('Enter');

  await expect(dialog()).toHaveCount(0);
  await expect(cell(today).locator('.entry')).toContainText('Dentist');
  expect(await disk('Calendar/Dentist.md')).toBe(
    `---\ndate: ${today}\nstartTime: 10:00\nendTime: 11:30\nlocation: Main street 4\ntags:\n  - health/teeth\n  - private\n---\n\n`,
  );

  await page.waitForTimeout(500); // The layout is saved a moment later.
  await app.close();
  await start();
  await expect(cell(today).locator('.entry')).toContainText('Dentist');

  await entry('Dentist').getByRole('button').click();
  await expect(field('Location')).toHaveValue('Main street 4');
  await dialog().getByRole('button', { name: 'Open note' }).click();
  await expect(page.locator('.dv-active-group .dv-active-tab')).toHaveText('Dentist');
  await expect(page.locator('.cm-content:visible')).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Bring $x^2$');
  await expect.poll(() => disk('Calendar/Dentist.md')).toContain('---\n\nBring $x^2$');
});

test('add a task, tick it off, and turn it into an event', async () => {
  await openCalendar();
  await button('New').click();
  await dialog().getByLabel('Task').check();
  await field('Title').fill('Q&A: call Ann?');
  await dialog().getByRole('button', { name: 'Add' }).click();
  await expect(entry('call Ann')).toBeVisible();
  const saved = 'Calendar/Q&A call Ann.md';
  expect(await disk(saved)).toBe(`---\ntitle: "Q&A: call Ann?"\ndate: ${today}\ndone: false\n---\n\n`);

  await page.getByLabel('Done: Q&A: call Ann?').click();
  await expect.poll(() => disk(saved)).toContain('done: true');
  await expect(entry('call Ann')).toHaveClass(/done/);
  await expect(dialog()).toHaveCount(0);

  await entry('call Ann').getByRole('button').click();
  await dialog().getByLabel('Event').check();
  await dialog().getByRole('button', { name: 'Save' }).click();
  await expect(entry('call Ann').getByRole('checkbox')).toHaveCount(0);
  expect(await disk(saved)).not.toContain('done');
});

test('a new title renames the note and the links to it, and keeps what is in it', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Dentist.md'), `---\n# mine\ndate: ${today}\ncolor: red\n---\nMy text\n`);
  await openCalendar();
  await entry('Dentist').getByRole('button').click();
  await field('Title').fill('Doctor');
  await dialog().getByRole('button', { name: 'Save' }).click();
  await expect(entry('Doctor')).toBeVisible();
  await expect(entry('Dentist')).toHaveCount(0);
  expect(await disk('Calendar/Doctor.md')).toBe(`---\n# mine\ndate: ${today}\ncolor: red\n---\nMy text\n`);
  expect(await disk('Calendar/Dentist.md')).toBeNull();
  await expect.poll(() => disk('Home.md')).toContain('[[Doctor]]');
});

test('drag entries to another day and time', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Lunch.md'), `---\ndate: ${today}\nstartTime: 12:00\nendTime: 13:30\n---\n`);
  await openCalendar();
  await drag(entry('Lunch'), cell(other), { x: 40, y: 50 });
  await expect(cell(other).locator('.entry')).toContainText('Lunch');
  await expect.poll(() => disk('Calendar/Lunch.md')).toBe(`---\ndate: ${other}\nstartTime: 12:00\nendTime: 13:30\n---\n`);

  await button('Week').click();
  await expect(hours(other).locator('.entry')).toContainText('Lunch');
  // An hour is 48 pixels high, and the entry is held 6 pixels below its top.
  await drag(entry('Lunch'), hours(today), { x: 20, y: 9 * 48 + 6 });
  await expect.poll(() => disk('Calendar/Lunch.md')).toBe(`---\ndate: ${today}\nstartTime: 09:00\nendTime: 10:30\n---\n`);
  await expect(hours(today).locator('.entry')).toContainText('Lunch');

  await drag(entry('Lunch'), allDay(today), { x: 20, y: 35 });
  await expect(allDay(today).locator('.entry')).toContainText('Lunch');
  await expect.poll(() => disk('Calendar/Lunch.md')).toBe(`---\ndate: ${today}\n---\n`);
});

test('the week shows entries side by side, and a click on an hour starts there', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/One.md'), `---\ndate: ${today}\nstartTime: 09:00\nendTime: 11:00\nlocation: Lab\ntags: [work]\n---\n`);
  await fs.writeFile(file('Calendar/Two.md'), `---\ndate: ${today}\nstartTime: 10:00\ndone: false\n---\n`);
  await openCalendar();
  await button('Week').click();
  await expect(entry('One')).toContainText('Lab');
  await expect(entry('One')).toContainText('#work');
  await expect(entry('One')).toBeInViewport();
  const [one, two] = [(await entry('One').boundingBox())!, (await entry('Two').boundingBox())!];
  expect(two.x).toBeGreaterThanOrEqual(one.x + one.width);

  await hours(other).click({ position: { x: 20, y: 14 * 48 + 30 } });
  await expect(field('Start')).toHaveValue('14:30');
  await expect(field('End')).toHaveValue('15:30');
  await field('End').fill('01:00');
  await expect(dialog()).toContainText('Ends the next day.');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog()).toHaveCount(0);

  await button('Next week').click();
  await expect(entry('One')).toHaveCount(0);
  await button('Today').click();
  await expect(entry('One')).toBeVisible();
});

test('show one tag, including the tags inside it and those in the text', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Lab.md'), `---\ndate: ${today}\ntags: [work/lab]\n---\n`);
  await fs.writeFile(file('Calendar/Meet.md'), `---\ndate: ${today}\n---\nwith Bob #Work\n`);
  await fs.writeFile(file('Calendar/Party.md'), `---\ndate: ${today}\ntags: [workshop]\n---\n`);
  await openCalendar();
  await expect(page.locator('.entry')).toHaveCount(3);
  await page.getByLabel('Show tag').selectOption({ label: '#work' }).catch(() => page.getByLabel('Show tag').selectOption({ label: '#Work' }));
  await expect(page.locator('.entry')).toHaveCount(2);
  await expect(entry('Party')).toHaveCount(0);
});

test('changes from outside appear, notes that cannot be read are named, and deleting works', async () => {
  await app.evaluate(({ shell }) => {
    shell.trashItem = async (full) => (await process.getBuiltinModule('fs/promises')).rm(full, { recursive: true });
  });
  await openCalendar();
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Walk.md'), `---\ndate: ${today}\n---\n`);
  await expect(entry('Walk')).toBeVisible();
  await fs.writeFile(file('Calendar/Odd.md'), '---\ndate: tomorrow\n---\n');
  await expect(page.locator('.calendar .banner')).toContainText('“Odd” is not shown');
  await fs.writeFile(file('Calendar/Odd.md'), `---\ndate: ${other}\n---\n`);
  await expect(page.locator('.calendar .banner')).toHaveCount(0);

  await entry('Walk').getByRole('button').click();
  await dialog().getByRole('button', { name: 'Delete' }).click();
  await expect(entry('Walk')).toHaveCount(0);
  expect(await disk('Calendar/Walk.md')).toBeNull();
});

test('an edit in an open note is not undone by the calendar', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Walk.md'), `---\ndate: ${today}\ndone: false\n---\n`);
  await openCalendar();
  await command('open-right');
  await expect(page.locator('.calendar')).toHaveCount(2);
  await page.locator('.sidebar .row', { hasText: 'Calendar' }).click();
  await page.locator('.sidebar .row', { hasText: 'Walk' }).click();
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('typed just now');
  await page.locator('.calendar:visible').getByLabel('Done: Walk').click();
  await expect.poll(() => disk('Calendar/Walk.md')).toBe(`---\ndate: ${today}\ndone: true\n---\ntyped just now`);
  await expect(page.locator('.cm-content')).toContainText('done: true');
});

test('tags in notes are suggested, and a click finds everything with that tag', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Checkup.md'), `---\ndate: ${today}\ntags:\n  - health\n---\n`);
  await fs.writeFile(file('Other.md'), 'About #healthy food\n');
  await page.waitForTimeout(2000); // Suggestions are read again a moment after a change.
  await page.locator('.sidebar .row', { hasText: 'Home' }).click();
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('More #heal');
  await expect(page.locator('.cm-tooltip-autocomplete li')).toHaveText(['health', 'health/teeth', 'healthy']);
  await page.keyboard.press('Tab');
  await page.keyboard.type('\nEnd');
  await expect.poll(() => disk('Home.md')).toBe('See [[Dentist]] about #health/teeth\nMore #health\nEnd');

  await page.locator('.cm-hashtag', { hasText: /^#health$/ }).click();
  await expect(page.getByLabel('Search all notes')).toHaveValue('tag:#health');
  await expect(page.locator('.hit')).toHaveText(['CheckupCalendar', '- health', 'Home', 'See [[Dentist]] about #health/teeth', 'More #health']);
});

test('the calendar is readable in the dark', async () => {
  await fs.mkdir(file('Calendar'));
  await fs.writeFile(file('Calendar/Walk.md'), `---\ndate: ${today}\nstartTime: 08:00\nlocation: Park\n---\n`);
  await app.evaluate(({ nativeTheme }) => void (nativeTheme.themeSource = 'dark'));
  await openCalendar();
  const colors = (target: Locator) => target.first().evaluate((element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor]);
  await expect.poll(() => colors(page.locator('.calendar'))).toEqual(['rgb(220, 223, 228)', 'rgb(27, 29, 33)']);
  await expect.poll(() => colors(entry('Walk'))).toEqual(['rgb(220, 223, 228)', 'rgb(43, 53, 70)']);
  await button('New').click();
  await expect.poll(() => colors(dialog())).toEqual(['rgb(220, 223, 228)', 'rgb(27, 29, 33)']);
  await page.screenshot({ path: '/tmp/calendar-dark.png' });
});
