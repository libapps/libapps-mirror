// Copyright 2017 The ChromiumOS Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * @fileoverview nassh command instance tests.
 */

import {lib} from '../../libdot/index.js';
import {hterm} from '../../hterm/index.js';

import {localize} from './nassh.js';
import {
  CommandInstance, isSafeUriNasshOption, isSafeUriSshOption, parseDestination,
  parseURI, postProcessOptions, splitCommandLine, tokenizeOptions,
} from './nassh_command_instance.js';
import {WasmSubproc} from './nassh_subproc_wasm.js';

/**
 * Verify parsing of command lines.
 */
it('splitCommandLine', () => {
  const data = [
    // JS API.
    [undefined, [], ''],

    // Various unquoted scenarios.
    ['', [], ''],
    ['    ', [], ''],
    ['--', [], ''],
    [' --', [], ''],
    ['-- ', [], ''],
    [' -- ', [], ''],
    [' -- ls', [], 'ls'],
    ['-- ls  ', [], 'ls'],
    ['--ls', ['--ls'], ''],
    [' -4 ', ['-4'], ''],
    ['-4 -vvv', ['-4', '-vvv'], ''],
    ['-4 -vvv    ls /', ['-4', '-vvv', 'ls', '/'], ''],
    ['-4 -vvv --   ls   /  ', ['-4', '-vvv'], 'ls /'],
    ['-- ls -- /', [], 'ls -- /'],
    ['-4 -- ls -- /', ['-4'], 'ls -- /'],
    ['-- ls -v /', [], 'ls -v /'],

    // Now for some simple quotes.
    ['-o "foo bar" -l', ['-o', 'foo bar', '-l'], ''],
    ['-o "foo bar" ls "a b c"', ['-o', 'foo bar', 'ls', 'a b c'], ''],
    ['-o "foo bar" -- ls "a b c"', ['-o', 'foo bar'], 'ls "a b c"'],

    // Quoting the breaker makes us ignore it.  Not exactly guaranteed API,
    // but it's what we do now, and worth thinking about if we change.
    ['-x "--" ls "a b c"', ['-x', '--', 'ls', 'a b c'], ''],

    // Our parser doesn't handle more complicated quoting (yet?).
    // ['-o"foo bar" -o "foo bar"', ['-ofoo bar', '-o', 'foo bar'], ''],
  ];

  data.forEach((dataSet) => {
    const opts = splitCommandLine(dataSet[0]);
    assert.deepStrictEqual(dataSet[1], opts.args);
    assert.deepStrictEqual(dataSet[2], opts.command);
  });
});

/**
 * Check parsing of ssh:// URIs.
 */
describe('parseURI', () => {
  // A bunch of fields are undefined by default.
  const defaultFields = {
    'port': undefined,
    'relayHostname': undefined,
    'relayPort': undefined,
    'schema': undefined,
    'username': undefined,
  };

  // List the fields that each test requires or deviates from the default.
  const data = [
    // Strip off the leading URI schema.
    ['ssh://root@localhost',
     {'username': 'root', 'hostname': 'localhost', 'schema': 'ssh',
      'uri': 'root@localhost'}],
    ['web+ssh://root@localhost',
     {'username': 'root', 'hostname': 'localhost', 'schema': 'ssh',
      'uri': 'root@localhost'}],
    ['sftp://root@localhost',
     {'username': 'root', 'hostname': 'localhost', 'schema': 'sftp',
      'uri': 'root@localhost'}],
    ['web+sftp://root@localhost',
     {'username': 'root', 'hostname': 'localhost', 'schema': 'sftp',
      'uri': 'root@localhost'}],

    // Basic forms.
    ['localhost', {'hostname': 'localhost'}],
    ['root@localhost', {'username': 'root', 'hostname': 'localhost'}],
    ['u@h:2222', {'username': 'u', 'hostname': 'h', 'port': '2222'}],

    // IPv4 forms.
    ['u@192.168.86.1', {'username': 'u', 'hostname': '192.168.86.1'}],
    ['u@192.168.86.124:55',
     {'username': 'u', 'hostname': '192.168.86.124', 'port': '55'}],

    // IPv6 forms.
    ['u@[::1]', {'username': 'u', 'hostname': '::1'}],
    ['u@[::1%eth0]', {'username': 'u', 'hostname': '::1%eth0'}],
    ['u@[fe80::863a:4bff:feda:8d60]:33',
     {'username': 'u', 'hostname': 'fe80::863a:4bff:feda:8d60', 'port': '33'}],

    // Relay host extensions.
    ['u@h@relay', {'username': 'u', 'hostname': 'h', 'relayHostname': 'relay'}],
    ['u@h:20@relay',
     {'username': 'u', 'hostname': 'h', 'port': '20',
      'relayHostname': 'relay'}],
    ['u@h@relay:2234',
     {'username': 'u', 'hostname': 'h', 'relayHostname': 'relay',
      'relayPort': '2234'}],
    ['u@h:20@relay:2234',
     {'username': 'u', 'hostname': 'h', 'port': '20', 'relayHostname': 'relay',
      'relayPort': '2234'}],

    // Relay hosts using IPv6.
    ['u@h@[::1]', {'username': 'u', 'hostname': 'h', 'relayHostname': '::1'}],
    ['u@h:20@[::1]',
     {'username': 'u', 'hostname': 'h', 'port': '20', 'relayHostname': '::1'}],
    ['u@h@[::1%eth0]',
     {'username': 'u', 'hostname': 'h', 'relayHostname': '::1%eth0'}],
    ['u@h:20@[::1]:2234',
     {'username': 'u', 'hostname': 'h', 'port': '20', 'relayHostname': '::1',
      'relayPort': '2234'}],

    // Both using IPv6.
    ['u@[::1]@[::1]',
     {'username': 'u', 'hostname': '::1', 'relayHostname': '::1'}],
    ['u@[::1]:20@[::1]:40',
     {'username': 'u', 'hostname': '::1', 'port': '20', 'relayHostname': '::1',
      'relayPort': '40'}],

    // Accpetable escaped forms.
    ['u%40g@h', {'username': 'u@g', 'hostname': 'h'}],

    // Unaccpetable escaped forms.
    ['u@h%6eg', {'username': 'u', 'hostname': 'h%6eg'}],
    ['u@h:1%302', null],

    // Bad hostnames.
    ['u@>croash', null],
    ['u@[>croash]', null],

    // Various bad forms.
    ['u@-Q', null],
    ['u@h@--foo', null],
    ['u@h@r --foo', null],
    ['u@h@r\t--foo', null],

    // Fingerprints.
    ['u;fingerprint=foo@h',
     {'username': 'u', 'hostname': 'h', 'fingerprint': 'foo'}],

    // ssh params.
    ['u;-nassh-ssh-args=-vv%20-4@h',
     {'username': 'u', 'hostname': 'h',
      'nassh-ssh-args': '-vv -4'}],

    // nassh params.
    ['u;-nassh-args=--proxy-mode=some-mode@h',
     {'username': 'u', 'hostname': 'h',
      'nassh-args': '--proxy-mode=some-mode'}],

    // Empty args.
    ['u;-nassh-ssh-args=@h', {'username': 'u', 'hostname': 'h'}],

    // Valid incomplete param.
    ['u;-nassh-args=--proxy-mode=@h',
     {'username': 'u', 'hostname': 'h', 'nassh-args': '--proxy-mode='}],

    // Params combined.
    ['u;-nassh-args=--proxy-mode=some-mode;fingerprint=foo#;' +
     '-nassh-ssh-args="usingQuotMarks"@h',
     {'username': 'u', 'hostname': 'h',
      'nassh-args': '--proxy-mode=some-mode',
      'fingerprint': 'foo#', 'nassh-ssh-args': '"usingQuotMarks"'}],

    // Params combined with encoded chars.
    ['u;-nassh-args=--proxy-mode=ssh-fe%40google.com;fingerprint=foo#;' +
     '-nassh-ssh-args="using%3dEqual%3bAndSemicolon"@h',
     {'username': 'u', 'hostname': 'h',
      'nassh-args': '--proxy-mode=ssh-fe@google.com',
      'fingerprint': 'foo#', 'nassh-ssh-args': '"using=Equal;AndSemicolon"'}],

    // Different order.
    ['u;fingerprint=foo#;-nassh-ssh-args="usingQuotMarks";' +
     '-nassh-args=--proxy-mode=some-mode@h',
     {'username': 'u', 'hostname': 'h',
      'nassh-args': '--proxy-mode=some-mode',
      'fingerprint': 'foo#', 'nassh-ssh-args': '"usingQuotMarks"'}],

    // Unknown param is not added to the returning object.
    ['u;-unknown-param="dropTable"@h',
     {'username': 'u', 'hostname': 'h'}],
  ];

  data.forEach(([uri, fields]) => {
    it(uri, () => {
      const rv = parseURI(uri, true, true);
      if (rv === null) {
        assert.isNull(fields);
      } else {
        const expected = Object.assign({'uri': uri}, defaultFields, fields);
        assert.deepStrictEqual(rv, expected);
      }
    });
  });
});

/**
 * Check parsing of Secure Shell destinations.
 * Most test logic is in parseURI, so we focus on the little bit that isn't.
 */
describe('parseDestination', () => {
  const data = [
    // Registered protocol handler.
    ['uri:ssh://root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'ssh'}],
    ['uri:web+ssh://root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'ssh'}],
    ['uri:sftp://root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'sftp'}],
    ['uri:web+sftp://root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'sftp'}],
    ['uri:root@localhost', null],

    // URL escaped values.
    ['uri:ssh%3A//root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'ssh'}],
    ['uri:web+ssh%3A//root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'ssh'}],
    ['uri:sftp%3A//root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'sftp'}],
    ['uri:web+sftp%3A//root@localhost',
     {'user': 'root', 'host': 'localhost', 'schema': 'sftp'}],

    // For non-URI handler, we'll preserve the prefix.
    ['ssh://root@localhost', {'user': 'ssh://root', 'host': 'localhost'}],

    // Blank URIs.
    ['uri:ssh%3A//', {'host': '>connections'}],
    ['uri:ssh%3A', {'host': '>connections'}],
    ['uri:web+ssh%3A//', {'host': '>connections'}],
    ['uri:web+ssh%3A', {'host': '>connections'}],
    ['uri:sftp%3A//', {'host': '>connections'}],
    ['uri:sftp%3A', {'host': '>connections'}],
    ['uri:web+sftp%3A//', {'host': '>connections'}],
    ['uri:web+sftp%3A', {'host': '>connections'}],

    // Normal form.
    ['root@localhost', {'user': 'root', 'host': 'localhost'}],

    // Handle relay settings.
    ['u@h@host', {'user': 'u', 'host': 'h',
                  'nasshOptions': '--proxy-host=host'}],
    ['u@h@host:1234', {'user': 'u', 'host': 'h',
                       'nasshOptions': '--proxy-host=host --proxy-port=1234'}],

    // Missing usernames get prompted.
    ['@localhost', {'user': '', 'host': 'localhost'}],
    ['localhost', {'host': 'localhost'}],
  ];

  data.forEach((dataSet) => {
    it(dataSet[0], () => {
      const rv = parseDestination(dataSet[0]);
      if (rv === null) {
        assert.isNull(dataSet[1], dataSet[0]);
      } else {
        assert.equal(dataSet[1].user, rv.username, dataSet[0]);
        assert.equal(dataSet[1].host, rv.hostname, dataSet[0]);
        assert.equal(dataSet[1].schema, rv.schema, dataSet[0]);
        assert.equal(dataSet[1].nasshOptions, rv.nasshOptions, dataSet[0]);
      }
    });
  });
});

/**
 * Verify parsing of command lines.
 */
it('tokenizeOptions', () => {
  let rv;

  // Check the empty set.  This should not fail.
  rv = tokenizeOptions();
  assert.equal('object', typeof rv);
  rv = tokenizeOptions('');
  assert.equal('object', typeof rv);
  rv = tokenizeOptions(' ');
  assert.equal('object', typeof rv);

  // Check the meaning of the options.
  rv = tokenizeOptions(
      // Check plain options.
      '--report-ack-latency ' +
      // Check options w/values.
      '--config=google ' +
      // Check off options.
      '--no-use-xhr ',
  );
  assert.equal('object', typeof rv);
  assert.isTrue(rv['--report-ack-latency']);
  assert.equal('google', rv['--config']);
  assert.isFalse(rv['--use-xhr']);

  // Check for bad options.
  assert.throws(() => tokenizeOptions('blah'));
});

/**
 * Verify safe URI nassh option checking.
 */
it('isSafeUriNasshOption', () => {
  // Options we allow via URI.
  // Yes, this duplicates safeUriNasshOptions a bit, but considering the
  // sensitive security aspect, we prefer to have this extra layer.
  const safeOptions = [
    '--config',
    '--no-config',
    '--egress-domain',
    '--no-egress-domain',
    '--proxy-mode',
    '--no-proxy-mode',
    '--proxy-host',
    '--no-proxy-host',
    '--proxy-port',
    '--no-proxy-port',
    '--proxy-user',
    '--no-proxy-user',
    '--ssh-agent',
    '--no-ssh-agent',
    '--welcome',
    '--no-welcome',
  ];

  const unsafeOptions = [
    // Options we don't allow currently.
    '--use-ssl',
    '--use-xhr',
    // Same leading prefix as a safe option.
    '--welcome1',
    // Unknown option.
    '--foooo',
    // Field trials can do all sorts of stuff.
    '--field-trial',
    '--field-trial-foo',
  ];

  safeOptions.forEach((option) => {
    assert.isTrue(isSafeUriNasshOption(option), option);
  });

  unsafeOptions.forEach((option) => {
    assert.isFalse(isSafeUriNasshOption(option), option);
  });
});

/**
 * Verify safe URI ssh option checking.
 */
it('isSafeUriSshOption', () => {
  // Options we allow via URI.
  // Yes, this duplicates safeUriSshOptions a bit, but considering the
  // sensitive security aspect, we prefer to have this extra layer.
  const safeOptions = [
    '-4', '-6', '-a', '-A', '-C', '-q', '-Q', '-v', '-V',
    '-oEnableEscapeCommandline=yes',
  ];

  const unsafeOptions = [
    // Options we don't allow currently.
    '-D',
    '-F',
    '-L',
    '-o',
    '-O',
    '-R',
    // Same leading prefix as a safe option.
    '-41',
    // Long option similar to a safe option.
    '--4',
    // Unknown option.
    '-1',
  ];

  safeOptions.forEach((option) => {
    assert.isTrue(isSafeUriSshOption(option), option);
  });

  unsafeOptions.forEach((option) => {
    assert.isFalse(isSafeUriSshOption(option), option);
  });
});

/**
 * Check address/hostname proxy-host handling.
 */
describe('proxy-host-addresses', () => {
  const data = [
    // Hostnames.
    ['example.com', 'example.com'],
    // IPv4.
    ['127.0.0.1', '127.0.0.1'],
    // IPv6.
    ['::1', '[::1]'],
    ['[::1]', '[::1]'],
    ['2607:f8b0:4007:80e::200e', '[2607:f8b0:4007:80e::200e]'],
    ['[2607:f8b0:4007:80e::200e]', '[2607:f8b0:4007:80e::200e]'],
  ];

  data.forEach(([host, expected]) => {
    it(`--proxy-host=${host}`, () => {
      // First verify the tokenization phase.
      let rv = tokenizeOptions(`--proxy-host=${host}`);
      assert.equal(rv['--proxy-host'], host);
      // Then verify the post processing phase.
      rv = postProcessOptions(rv, host, '', false);
      assert.equal(rv['--proxy-host'], expected);
    });
  });
});

/**
 * Verify default proxy-host settings.
 */
describe('default-proxy-host', () => {
  const modeOld = 'corp-relay@google.com';
  const modev4 = 'corp-relay-v4@google.com';
  const tests = [
    // Proxy host unrelated to Google.
    ['--proxy-host=proxy.example.com', 'example.com',
     undefined, 'proxy.example.com', 'root',
     undefined, undefined, modeOld, undefined, undefined],

    // Default Google settings.
    ['--config=google', 'example.com', '443', 'sup-ssh-relay.corp.google.com',
     'root', 'ssh-relay-fallback.corp.google.com',
     'example.com', modev4, true, undefined],

    // Default cloudtop Google settings.
    ['--config=google', 'example.c.googlers.com', '443',
     'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.c.googlers.com',
     modev4, true, undefined],

    // Default internal GCE settings.
    ['--config=google', 'example.internal.gcpnode.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.internal.gcpnode.com',
     modev4, true, undefined],
    ['--config=google', 'example.proxy.gcpnode.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.proxy.gcpnode.com',
     modev4, true, undefined],

    // Explicit proxy settings override defaults.
    ['--config=google --proxy-host=example.com', 'example.c.googlers.com',
     '443', 'example.com', 'root', 'sup-ssh-relay.corp.google.com',
     'example.c.googlers.com', modev4, true, undefined],

    // Username settings.
    ['--config=google --proxy-host=example.com --proxy-user=user',
     'example.c.googlers.com', '443', 'example.com', 'user',
     'sup-ssh-relay.corp.google.com', 'example.c.googlers.com',
     modev4, true, undefined],

    // Proxy fallback settings.
    ['--config=google --proxy-host-fallback=fallback.com', 'example.com',
     '443', 'sup-ssh-relay.corp.google.com', 'root',
     'fallback.com', 'example.com', modev4, true, undefined],
    ['--config=google --proxy-host-fallback=fallback.com',
     'example.c.googlers.com', '443', 'ssh-relay-router.corp.google.com',
     'root', 'fallback.com', 'example.c.googlers.com',
     modev4, true, undefined],

    // Remote host settings.
    ['--config=google --proxy-remote-host=remote.com', 'example.com',
     '443', 'sup-ssh-relay.corp.google.com', 'root',
     'ssh-relay-fallback.corp.google.com', 'remote.com',
     modev4, true, undefined],
    ['--config=google --proxy-remote-host=remote.com', 'example.c.googlers.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'remote.com', modev4, true, undefined],

    // Mode settings.
    ['--config=google --proxy-mode=foo', 'example.com',
     '443', 'sup-ssh-relay.corp.google.com', 'root',
     'ssh-relay-fallback.corp.google.com', 'example.com',
      'foo', false, undefined],
    ['--config=google --proxy-mode=foo', 'example.internal.gcpnode.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.internal.gcpnode.com',
     'foo', false, undefined],

    // Resume settings.
    ['--config=google --resume-connection', 'example.com',
     '443', 'sup-ssh-relay.corp.google.com', 'root',
     'ssh-relay-fallback.corp.google.com', 'example.com',
     modev4, true, undefined],
    ['--config=google --no-resume-connection', 'example.internal.gcpnode.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.internal.gcpnode.com',
     modev4, false, undefined],

    // Egress domain settings.
    ['--config=google --egress-domain=external', 'example.c.googlers.com',
     '443', 'ssh-relay-router.corp.google.com', 'root',
     'sup-ssh-relay.corp.google.com', 'example.c.googlers.com',
     modev4, true, 'external'],
  ];

  tests.forEach(([options, host, port, relay, user, fallback, remote, mode,
      resume, egressDomain]) => {
    it(`default relay for '${options}' & '${host}'`, () => {
      let rv = tokenizeOptions(options);
      rv = postProcessOptions(rv, host, 'root', false);
      assert.equal(port, rv['--proxy-port']);
      assert.equal(relay, rv['--proxy-host']);
      assert.equal(user, rv['--proxy-user']);
      assert.equal(fallback, rv['--proxy-host-fallback']);
      assert.equal(remote, rv['--proxy-remote-host']);
      assert.equal(mode, rv['--proxy-mode']);
      assert.equal(resume, rv['--resume-connection']);
      assert.equal(egressDomain, rv['--egress-domain']);
    });
  });
});

/**
 * Verify default ssh-agent forwarding settings.
 */
describe('default-ssh-agent', () => {
  const tests = [
    // Host unrelated to Google.
    ['example.com', false],
    // Google host, but not one we should forward to.
    ['google.com', false],
    // Hosts we should forward by default.
    ['xxx.yyy.corp.google.com', true],
    ['xxx.yyy.corp', true],
    ['xxx.cloud.googlecorp.com', true],
    ['xxx.c.googlers.com', true],
  ];

  tests.forEach(([host, expected]) => {
    it(`forwarding for ${host}`, () => {
      let rv = tokenizeOptions('--config=google');
      rv = postProcessOptions(rv, host, '', false);
      assert.equal(rv['auth-agent-forward'], expected);
    });
  });
});

/**
 * Mock Location that records navigations instead of performing them.
 *
 * @extends {Location}
 */
class MockLocation {
  /** @param {string} href The URL the tab starts at. */
  constructor(href) {
    /** @override */
    this.href = href;
  }

  /**
   * @param {!URL|string} url
   * @override
   */
  replace(url) {
    this.href = `${url}`;
  }
}

/**
 * Mock History that applies state changes to a MockLocation.
 *
 * @extends {History}
 */
class MockHistory {
  /** @param {!MockLocation} location The location to update. */
  constructor(location) {
    this.location_ = location;
    /** @type {!Array<string>} URLs passed to replaceState, in order. */
    this.replaced = [];
  }

  /**
   * @param {*} data
   * @param {string} title
   * @param {!URL|string=} url
   * @override
   */
  replaceState(data, title, url) {
    this.replaced.push(`${url}`);
    this.location_.href = `${url}`;
  }
}

/**
 * Tests for the canonicalized-hostname URL parameter.
 */
describe('url-updates', () => {
  // The user-visible query parameter name; see docs/FAQ.md.
  const PARAM = 'canonicalized-hostname';

  /**
   * Create an instance backed by mock Location & History objects.
   *
   * @param {string} href The URL the tab starts at.
   * @return {{instance: !CommandInstance, location: !MockLocation,
   *     history: !MockHistory}}
   */
  const setup = (href) => {
    const location = new MockLocation(href);
    const history = new MockHistory(location);
    const instance = new CommandInstance({
      io: new hterm.Terminal.IO(/** @type {!hterm.Terminal} */ ({})),
      syncStorage: new lib.Storage.Memory(),
      terminalLocation: location,
      terminalHistory: history,
    });
    return {instance, location, history};
  };

  it('setHostnameParam_ sets the param and keeps the hash', () => {
    const {instance, location, history} =
        setup('chrome-extension://id/html/nassh.html#profile-id:6966');
    instance.setHostnameParam_('example.c.googlers.com');
    const url = new URL(location.href);
    assert.equal(url.searchParams.get(PARAM), 'example.c.googlers.com');
    assert.equal(url.hash, '#profile-id:6966');
    assert.equal(history.replaced.length, 1);
  });

  it('setHostnameParam_ keeps unrelated query params', () => {
    const {instance, location} = setup(
        'chrome-untrusted://terminal/html/terminal_ssh.html' +
        '?settings_profile=default#profile-id:6966');
    instance.setHostnameParam_('10.0.0.1');
    const url = new URL(location.href);
    assert.equal(url.searchParams.get('settings_profile'), 'default');
    assert.equal(url.searchParams.get(PARAM), '10.0.0.1');
    assert.equal(url.hash, '#profile-id:6966');
  });

  it('setHostnameParam_ clears the param', () => {
    const {instance, location} = setup(
        `chrome-extension://id/html/nassh.html?${PARAM}=stale#profile-id:6966`);
    instance.setHostnameParam_(undefined);
    assert.isFalse(new URL(location.href).searchParams.has(PARAM));
  });

  it('connectTo records the typed host, then the connect attempt refines it',
     async () => {
    const {instance, location, history} =
        setup('chrome-extension://id/html/nassh.html#profile-id:6966');

    // Up to the point ssh starts, the URL carries what the user entered.
    let finalized = false;
    await instance.connectTo(
        {username: 'u', hostname: 'alias-host', port: 22},
        async () => {
          finalized = true;
        });
    assert.isTrue(finalized);
    assert.equal(new URL(location.href).searchParams.get(PARAM), 'alias-host');
    assert.equal(new URL(location.href).hash, '#profile-id:6966');

    // Once ssh applies ssh_config (Host alias-host -> HostName ...), the
    // connect attempt hook rewrites it in place.
    instance.setHostnameParam_('example.c.googlers.com');
    const url = new URL(location.href);
    assert.equal(url.searchParams.get(PARAM), 'example.c.googlers.com');
    assert.equal(url.hash, '#profile-id:6966');
    assert.deepStrictEqual(
        history.replaced.map((u) => new URL(u).searchParams.get(PARAM)),
        ['alias-host', 'example.c.googlers.com']);
  });

  it('connectTo does not record internal destinations', async () => {
    const {instance, history} =
        setup('chrome-extension://id/html/nassh.html#profile-id:6966');
    await instance.connectTo({hostname: '>connections'});
    assert.deepStrictEqual(history.replaced, []);
  });
});

/**
 * Tests for CommandInstance.prototype.reconnect and exit.
 */
describe('reconnect-and-exit', () => {
  const EXPECTED_MOUSE_RESET_SEQ = '\x1b[?9;1000;1002;1003;1006;1016l';
  const EXPECTED_RECONNECT_RESET_SEQ =
      `${EXPECTED_MOUSE_RESET_SEQ}\x1b[?1047l\x1b[!p`;

  /**
   * Create a CommandInstance wired to a fake terminal that records output.
   *
   * @param {{isMount: (boolean|undefined),
   *     onExit: (function(number)|undefined)}=} options
   * @return {{instance: !CommandInstance, terminal: !hterm.Terminal,
   *     printed: !Array<string>, connected: !Array<string>,
   *     overlays: !Array<!Node|string>}}
   */
  const setup = ({isMount = false, onExit = undefined} = {}) => {
    const printed = [];
    const connected = [];
    const overlays = [];
    const fakeTerminal = /** @type {!hterm.Terminal} */ ({
      interpret: (str) => {
        printed.push(str);
      },
      showOverlay: (msg) => {
        overlays.push(msg);
      },
      hideOverlay: () => {},
    });
    const io = new hterm.Terminal.IO(fakeTerminal);
    fakeTerminal.io = io;

    const instance = new CommandInstance({
      io,
      syncStorage: new lib.Storage.Memory(),
      isMount,
      onExit,
    });
    instance.connectToArgString = async (argstr) => {
      connected.push(argstr);
    };
    return {instance, terminal: fakeTerminal, printed, connected, overlays};
  };

  it('reconnect resets terminal modes, program state, and reconnects', () => {
    const {instance, printed, connected} = setup();
    let terminated = false;
    instance.program_ = /** @type {!WasmSubproc} */ ({
      terminate: () => {
        terminated = true;
      },
    });
    instance.stdoutAcknowledgeCount_ = 42;
    instance.stderrAcknowledgeCount_ = 7;
    instance.exited_ = true;

    instance.reconnect('profile-id:1234');

    assert.deepStrictEqual(printed, [EXPECTED_RECONNECT_RESET_SEQ]);
    assert.isTrue(terminated);
    assert.isNull(instance.program_);
    assert.equal(instance.stdoutAcknowledgeCount_, 0);
    assert.equal(instance.stderrAcknowledgeCount_, 0);
    assert.isFalse(instance.exited_);
    assert.deepStrictEqual(connected, ['profile-id:1234']);
  });

  it('reconnect handles case when no program is running', () => {
    const {instance, printed, connected} = setup();
    instance.program_ = null;
    instance.exited_ = true;

    instance.reconnect('user@example.com');

    assert.deepStrictEqual(printed, [EXPECTED_RECONNECT_RESET_SEQ]);
    assert.isNull(instance.program_);
    assert.isFalse(instance.exited_);
    assert.deepStrictEqual(connected, ['user@example.com']);
  });

  it('exit disables mouse tracking without leaving alt screen', () => {
    const {instance, terminal, printed, overlays} = setup();
    let terminated = false;
    instance.program_ = /** @type {!WasmSubproc} */ ({
      terminate: () => {
        terminated = true;
      },
    });

    instance.exit(255, false);

    assert.deepStrictEqual(printed, [EXPECTED_MOUSE_RESET_SEQ]);
    assert.isTrue(terminated);
    assert.isNull(instance.program_);
    assert.isTrue(instance.exited_);
    assert.equal(overlays.length, 1);
    assert.notStrictEqual(terminal.io, instance.io);

    // Calling exit() a second time is a no-op.
    instance.exit(255, false);
    assert.deepStrictEqual(printed, [EXPECTED_MOUSE_RESET_SEQ]);
    assert.equal(overlays.length, 1);
  });

  it('exit does not write terminal reset sequences for mount sessions', () => {
    let exitCode = null;
    const {instance, printed, overlays} = setup({
      isMount: true,
      onExit: (code) => {
        exitCode = code;
      },
    });

    instance.exit(0, false);

    assert.deepStrictEqual(printed, []);
    assert.deepStrictEqual(overlays, []);
    assert.isTrue(instance.exited_);
    assert.equal(exitCode, 0);
  });
});

/**
 * Tests for proxy-host trust prompting.
 */
describe('proxy-host-prompt', () => {
  /**
   * Create a CommandInstance with mock terminal overlay & memory storage.
   *
   * @return {{
   *   instance: !CommandInstance,
   *   getOverlay: function(): (?Node|string),
   *   getExitCode: function(): ?number,
   * }}
   */
  const setup = () => {
    let overlayNode = null;
    let exitCode = null;
    const location = new MockLocation(
        'chrome-extension://id/html/nassh.html#profile-id:6966');
    const history = new MockHistory(location);
    const terminal = /** @type {!hterm.Terminal} */ ({
      interpret: () => {},
      showOverlay: (node) => {
        overlayNode = node;
      },
      hideOverlay: () => {
        overlayNode = null;
      },
    });
    const io = new hterm.Terminal.IO(terminal);
    terminal.io = io;
    const instance = new CommandInstance({
      io,
      localStorage: new lib.Storage.Memory(),
      syncStorage: new lib.Storage.Memory(),
      terminalLocation: location,
      terminalHistory: history,
      onExit: (code) => {
        exitCode = code;
      },
    });
    return {
      instance,
      getOverlay: () => overlayNode,
      getExitCode: () => exitCode,
    };
  };

  it('prompts and saves when user accepts new proxy-host', async () => {
    const {instance, getOverlay} = setup();

    const promise = instance.promptForProxyHost_('relay.example.com');
    // Wait for readStorage() in promptForProxyHost_ to complete.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const overlay = /** @type {!Element} */ (getOverlay());
    assert.isNotNull(overlay);
    const buttons = overlay.querySelectorAll('button');
    assert.equal(buttons.length, 2);
    assert.equal(buttons[0].textContent, localize('OK_BUTTON_LABEL'));
    assert.equal(buttons[1].textContent, localize('CANCEL_BUTTON_LABEL'));

    buttons[0].click();
    assert.isTrue(await promise);
    assert.isNull(getOverlay());
    assert.deepStrictEqual(
        instance.localPrefs_.get('known-proxy-hosts'),
        ['relay.example.com']);

    // Second check for the same host should not prompt.
    assert.isTrue(await instance.promptForProxyHost_('relay.example.com'));
    assert.isNull(getOverlay());
  });

  it('aborts connectTo when user rejects new proxy-host', async () => {
    const {instance, getOverlay, getExitCode} = setup();

    let finalized = false;
    const connectPromise = instance.connectTo({
      username: 'u',
      hostname: 'h',
      nasshOptions:
          '--proxy-host=untrusted.example.com --proxy-mode=websockify',
    }, async () => {
      finalized = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    const overlay = /** @type {!Element} */ (getOverlay());
    assert.isNotNull(overlay);
    const buttons = overlay.querySelectorAll('button');
    buttons[1].click();

    await connectPromise;
    assert.isFalse(finalized);
    assert.isTrue(instance.exited_);
    assert.deepStrictEqual(instance.localPrefs_.get('known-proxy-hosts'), []);

    // Dismiss the disconnect overlay to trigger onExit.
    terminalKeystroke(instance, 'x');
    assert.equal(getExitCode(), -1);
  });

  it('--config=google automatically trusts default proxy-host', async () => {
    const rv = postProcessOptions(
        tokenizeOptions('--config=google'),
        'example.c.googlers.com', 'root', false);
    assert.equal(rv['--proxy-host'], 'ssh-relay-router.corp.google.com');
    assert.equal(rv['default-proxy-host'], 'ssh-relay-router.corp.google.com');

    const {instance, getOverlay} = setup();
    let finalized = false;
    await instance.connectTo({
      username: 'root',
      hostname: 'example.c.googlers.com',
      nasshOptions: '--config=google --proxy-mode=websockify',
    }, async () => {
      finalized = true;
    });
    assert.isTrue(finalized);
    assert.isNull(getOverlay());
    assert.deepStrictEqual(
        instance.localPrefs_.get('known-proxy-hosts'),
        ['ssh-relay-router.corp.google.com']);

    // An explicit --proxy-host override with --config=google still prompts.
    let overrideFinalized = false;
    const overridePromise = instance.connectTo({
      username: 'root',
      hostname: 'example.c.googlers.com',
      nasshOptions:
          '--config=google --proxy-host=evil.example.com ' +
          '--proxy-mode=websockify',
    }, async () => {
      overrideFinalized = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const overlay = /** @type {!Element} */ (getOverlay());
    assert.isNotNull(overlay);
    overlay.querySelectorAll('button')[1].click();
    await overridePromise;
    assert.isFalse(overrideFinalized);
  });

  it('connectTo automatically trusts profile proxy-host', async () => {
    const {instance, getOverlay} = setup();

    const saved = instance.prefs_.createProfile();
    saved.set('description', 'saved');
    saved.set('username', 'u');
    saved.set('hostname', 'h');
    saved.set('nassh-options',
              '--proxy-host=saved.example.com --proxy-mode=websockify');

    // Another profile's proxy-host should not be trusted until connected.
    const other = instance.prefs_.createProfile();
    other.set('nassh-options', '--proxy-host=other.example.com');

    const params = instance.prefsToConnectParams_(saved);
    assert.isTrue(params.fromProfile);

    let finalized = false;
    await instance.connectTo(params, async () => {
      finalized = true;
    });
    assert.isTrue(finalized);
    assert.isNull(getOverlay());
    assert.deepStrictEqual(
        instance.localPrefs_.get('known-proxy-hosts'),
        ['saved.example.com']);

    // The other profile's proxy-host was not scanned, so it still prompts.
    const promptPromise = instance.promptForProxyHost_('other.example.com');
    await new Promise((resolve) => setTimeout(resolve, 0));
    const overlay = /** @type {!Element} */ (getOverlay());
    assert.isNotNull(overlay);
    overlay.querySelectorAll('button')[1].click();
    assert.isFalse(await promptPromise);
  });

  /**
   * Send a keystroke to the active IO on the instance.
   *
   * @param {!CommandInstance} instance
   * @param {string} key
   */
  const terminalKeystroke = (instance, key) => {
    instance.io.terminal_.io.onVTKeystroke(key);
  };
});
