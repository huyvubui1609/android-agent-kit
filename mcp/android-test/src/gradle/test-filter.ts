/**
 * Decides which test classes a Gradle `--tests` filter selects as a whole, so that the results of
 * a run of every test can be narrowed to the filter without a second, filtered run.
 *
 * Gradle selects a test when the filter, with `*` as a wildcard, matches the class name or the
 * class name followed by `.` and the method name. A filter that starts with an uppercase letter is
 * compared with the simple class name. Only the class half can be decided from a JUnit XML report,
 * because the report holds the display name of a test, which need not be its method name.
 */
export interface ClassSelection {
  /** True when the filter selects every test of the class, or of a class that encloses it. */
  selectsClass: (className: string) => boolean;
  /** True when the filter could select single test methods of the class. */
  maySelectTestIn: (className: string) => boolean;
}

function globToRegExp(glob: string): RegExp {
  const literals = glob.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${literals.join('.*')}$`);
}

export function classSelection(filter: string): ClassSelection {
  const pattern = globToRegExp(filter);
  const bySimpleName = /^\p{Lu}/u.test(filter);
  const target = (className: string): string =>
    bySimpleName ? className.slice(className.lastIndexOf('.') + 1) : className;

  // A method name has no dot, so a match of `Class.method` ends inside the text after the last
  // dot of the filter. The class name and its dot are then matched by the filter up to that last
  // dot, or by the filter up to one of the wildcards that follow it.
  const lastDot = filter.lastIndexOf('.');
  const head = filter.slice(0, lastDot + 1);
  const tail = filter.slice(lastDot + 1);
  const classPrefixes: RegExp[] = [];
  if (head !== '' && tail !== '') {
    classPrefixes.push(globToRegExp(head));
  }
  for (let index = tail.indexOf('*'); index !== -1; index = tail.indexOf('*', index + 1)) {
    classPrefixes.push(globToRegExp(head + tail.slice(0, index + 1)));
  }

  return {
    selectsClass: (className) => {
      // Gradle runs a nested class with the class that encloses it.
      for (let name = className; name !== ''; name = name.slice(0, name.lastIndexOf('$'))) {
        if (pattern.test(target(name))) {
          return true;
        }
        if (!name.includes('$')) {
          break;
        }
      }
      return false;
    },
    maySelectTestIn: (className) => {
      const prefix = `${target(className)}.`;
      return classPrefixes.some((candidate) => candidate.test(prefix));
    },
  };
}
