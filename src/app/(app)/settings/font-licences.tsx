// The faces the pages are set in and the licence of each, as the package names them (the owner's answers
// `v4a0-font-licence-notice` and `v4a2-new-words`: the licence in words, linked to its own text).
import { fontLicences } from '@ekdotico/domico/fonts';
import styles from '../../pages.module.css';

// For each code the package names, the licence's name and the address of its text, as its steward SIL publishes
// it. A code the package adds and this does not hold fails the typecheck.
const LICENCES: Record<(typeof fontLicences)[keyof typeof fontLicences], { name: string; text: string }> = {
  'OFL-1.1': {
    name: 'SIL Open Font License 1.1',
    text: 'https://openfontlicense.org/open-font-license-official-text/',
  },
};

export function FontLicences() {
  return (
    <footer className={styles.licences}>
      <ul className={styles.licenceList}>
        {Object.entries(fontLicences).map(([face, licence]) => (
          <li key={face}>
            {`${face}, `}
            {/* A link that leaves the site opens in a new tab (the owner's rule of 23 November 2026). */}
            <a href={LICENCES[licence].text} target="_blank" rel="noopener noreferrer">
              {LICENCES[licence].name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
    </footer>
  );
}
