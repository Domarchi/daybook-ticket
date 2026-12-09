const { addReleaseSigning } = require('../with-release-signing');

/** The part of android/app/build.gradle that Expo generates today (SDK 58). */
const TEMPLATE = `
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
`;

describe('firma de la versión instalable', () => {
  const result = addReleaseSigning(TEMPLATE);

  it('agrega la llave propia solo si Gradle la recibe', () => {
    expect(result).toContain("if (project.hasProperty('DAYBOOK_RELEASE_STORE_FILE'))");
    expect(result).toContain('storeFile file(DAYBOOK_RELEASE_STORE_FILE)');
  });

  it('la versión instalable usa la llave propia, y la de prueba sigue con la llave debug', () => {
    expect(result).toContain(
      "signingConfig project.hasProperty('DAYBOOK_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    );
    expect(result.match(/signingConfig signingConfigs\.debug/g)).toHaveLength(1);
  });

  it('no escribe ninguna contraseña en el archivo', () => {
    expect(result).not.toMatch(/storePassword '(?!android')/);
  });

  it('aplicarlo dos veces no cambia nada, y avisa si la plantilla cambia de forma', () => {
    expect(addReleaseSigning(result)).toBe(result);
    expect(() => addReleaseSigning('android { }')).toThrow('cambió de forma');
  });
});
