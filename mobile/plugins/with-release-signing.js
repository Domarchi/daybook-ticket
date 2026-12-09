// Signs the release build with the owner's key when Gradle is given one, and with the public debug key otherwise
// (a rehearsal build that can be installed but never shipped). The key and its passwords never live in this
// repository: they are Gradle properties, usually in ~/.gradle/gradle.properties on the machine that builds.
//
//   DAYBOOK_RELEASE_STORE_FILE=/ruta/privada/daybook-ticket.jks
//   DAYBOOK_RELEASE_STORE_PASSWORD=…
//   DAYBOOK_RELEASE_KEY_ALIAS=daybook-ticket
//   DAYBOOK_RELEASE_KEY_PASSWORD=…
const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_CONFIG = `
        release {
            if (project.hasProperty('DAYBOOK_RELEASE_STORE_FILE')) {
                storeFile file(DAYBOOK_RELEASE_STORE_FILE)
                storePassword DAYBOOK_RELEASE_STORE_PASSWORD
                keyAlias DAYBOOK_RELEASE_KEY_ALIAS
                keyPassword DAYBOOK_RELEASE_KEY_PASSWORD
            }
        }`;
const SIGNED = `signingConfig project.hasProperty('DAYBOOK_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`;

/** Pure text change, exported so a test can prove it against the template Expo generates. */
function addReleaseSigning(gradle) {
  if (gradle.includes('DAYBOOK_RELEASE_STORE_FILE')) return gradle;
  const debugConfig = /(signingConfigs\s*\{\s*debug\s*\{[^}]*\})/;
  const releaseType = /(release\s*\{[^}]*?)signingConfig signingConfigs\.debug/;
  if (!debugConfig.test(gradle) || !releaseType.test(gradle))
    throw new Error('with-release-signing: el build.gradle generado cambió de forma; revisa el plugin.');
  return gradle.replace(debugConfig, `$1${RELEASE_CONFIG}`).replace(releaseType, `$1${SIGNED}`);
}

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, gradleConfig => {
    gradleConfig.modResults.contents = addReleaseSigning(gradleConfig.modResults.contents);
    return gradleConfig;
  });
};
module.exports.addReleaseSigning = addReleaseSigning;
