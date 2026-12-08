import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const realm = JSON.parse(await readFile('infra/keycloak/realm-chappi.json', 'utf8'));
const flow = (alias) => realm.authenticationFlows.find((f) => f.alias === alias);

test('web clients use the code flow with PKCE and nothing weaker', () => {
  assert.deepEqual(realm.clients.map((c) => c.clientId).sort(), ['brand-hub', 'ops-console', 'supplier-portal']);
  for (const client of realm.clients) {
    assert.equal(client.publicClient, true, client.clientId);
    assert.equal(client.standardFlowEnabled, true, client.clientId);
    assert.equal(client.implicitFlowEnabled, false, client.clientId);
    assert.equal(client.directAccessGrantsEnabled, false, client.clientId);
    assert.equal(client.attributes['pkce.code.challenge.method'], 'S256', client.clientId);
    assert.ok(client.defaultClientScopes.includes('acr') && client.defaultClientScopes.includes('phone'));
    assert.match(client.redirectUris[0], /^\$\{[A-Z_]+_URL\}\/\*$/);
  }
});

test('the browser flow asks for an authenticator code at level 2, which the API calls mfa', () => {
  assert.equal(realm.browserFlow, 'chappi browser');
  assert.deepEqual(JSON.parse(realm.attributes['acr.loa.map']), { password: 1, mfa: 2 });
  const levels = flow('chappi forms').authenticationExecutions.map((e) => [e.flowAlias, e.requirement]);
  assert.deepEqual(levels, [['chappi level 1', 'CONDITIONAL'], ['chappi level 2', 'CONDITIONAL']]);
  const level2 = flow('chappi level 2').authenticationExecutions.map((e) => e.authenticator);
  assert.deepEqual(level2, ['conditional-level-of-authentication', 'auth-otp-form']);
  const config = realm.authenticatorConfig.find((c) => c.alias === 'chappi level 2 condition');
  assert.equal(config.config['loa-condition-level'], '2');
});

test('only an admin sets the phone that ties a web login to a Chappi account', () => {
  const component = realm.components['org.keycloak.userprofile.UserProfileProvider'][0];
  const profile = JSON.parse(component.config['kc.user.profile.config'][0]);
  const phone = profile.attributes.find((a) => a.name === 'phoneNumber');
  assert.deepEqual(phone.permissions.edit, ['admin']);
  assert.equal(phone.validations.pattern.pattern, '^\\+234[0-9]{10}$');
  assert.equal(realm.registrationAllowed, false);
  assert.equal(realm.bruteForceProtected, true);
});
