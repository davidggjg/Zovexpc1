/**
 * electron-builder ships Hebrew texts for only a few installer messages, and
 * even those are stored under the key "he", which its own code maps to
 * "he_HE" instead of "he_IL" — so they are dropped and the installer falls
 * back to English. This adds a complete Hebrew set under "he_IL" to the
 * installed copy of its message files. Runs after `npm install`; safe to run
 * repeatedly and never fails the install.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const MESSAGES = {
  win7Required: 'נדרשת מערכת Windows 7 ומעלה',
  x64WinRequired: 'נדרשת מערכת Windows בת 64 סיביות',
  appRunning: '${PRODUCT_NAME} פועלת כרגע.\nלחץ על אישור כדי לסגור אותה.\nאם היא לא נסגרת, נסה לסגור אותה ידנית.',
  appCannotBeClosed: 'לא ניתן לסגור את ${PRODUCT_NAME}.\nסגור אותה ידנית ולחץ על נסה שוב כדי להמשיך.',
  installing: 'מתקין, אנא המתן...',
  areYouSureToUninstall: 'האם אתה בטוח שברצונך להסיר את ${PRODUCT_NAME}?',
  decompressionFailed: 'פתיחת הקבצים נכשלה. נסה להריץ את ההתקנה שוב.',
  uninstallFailed: 'הסרת קבצי הגרסה הקודמת נכשלה. נסה להריץ את ההתקנה שוב.',
};

const ASSISTED = {
  chooseInstallationOptions: 'בחירת אפשרויות התקנה',
  chooseUninstallationOptions: 'בחירת אפשרויות הסרה',
  whichInstallationShouldBeRemoved: 'איזו התקנה להסיר?',
  whoShouldThisApplicationBeInstalledFor: 'עבור מי להתקין את היישום?',
  selectUserMode: 'בחר אם להתקין את התוכנה לכל המשתמשים במחשב או רק עבורך',
  whichInstallationRemove: 'התוכנה מותקנת גם לכל המשתמשים וגם למשתמש הנוכחי.\nאיזו התקנה להסיר?',
  freshInstallForAll: 'התקנה חדשה לכל המשתמשים (תידרש הרשאת מנהל)',
  freshInstallForCurrent: 'התקנה חדשה למשתמש הנוכחי בלבד.',
  onlyForMe: 'רק &עבורי',
  forAll: 'כל מי שמשתמש במחשב הזה (&כל המשתמשים)',
  loginWithAdminAccount: 'כדי להמשיך, התחבר עם חשבון ששייך לקבוצת המנהלים...',
  perUserInstallExists: 'כבר קיימת התקנה למשתמש הנוכחי.',
  perUserInstall: 'קיימת התקנה למשתמש הנוכחי.',
  perMachineInstallExists: 'כבר קיימת התקנה לכל המשתמשים.',
  perMachineInstall: 'קיימת התקנה לכל המשתמשים.',
  reinstallUpgrade: 'תתבצע התקנה מחדש או שדרוג.',
  uninstall: 'תתבצע הסרה.',
};

try {
  const require = createRequire(import.meta.url);
  const builderDir = path.dirname(require.resolve('app-builder-lib/package.json'));
  const requireFromBuilder = createRequire(path.join(builderDir, 'package.json'));
  const yaml = requireFromBuilder('js-yaml');

  for (const [file, texts] of [['messages.yml', MESSAGES], ['assistedMessages.yml', ASSISTED]]) {
    const target = path.join(builderDir, 'templates', 'nsis', file);
    if (!existsSync(target)) continue;
    const doc = yaml.load(readFileSync(target, 'utf8'));
    let changed = false;
    for (const [key, value] of Object.entries(texts)) {
      if (doc[key] && doc[key].he_IL !== value) { doc[key].he_IL = value; changed = true; }
    }
    if (changed) writeFileSync(target, yaml.dump(doc, { lineWidth: -1 }), 'utf8');
    console.log(`[installer-he] ${file}: ${changed ? 'patched' : 'already up to date'}`);
  }
} catch (err) {
  console.warn('[installer-he] skipped:', err instanceof Error ? err.message : err);
}
