// Copyright 2022 The ChromiumOS Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * @fileoverview Unit tests for terminal_emulator.js.
 */

import {lib} from '../../libdot/index.js';
import {hterm} from '../../hterm/index.js';

import {sleep} from './terminal_common.js';
import {A11yButtons, Modifier, XtermTerminal, XtermTerminalTestParams,
  encodeKeyCombo, keyCodes} from './terminal_emulator.js';
import {MockFunction, MockObject} from './terminal_test_mocks.js';
import {Terminal} from './xterm.js';

describe('XtermTerminal', function() {
  beforeEach(async function() {
    this.mocks = {
      term: new MockObject({
        buffer: {
          active: {
            viewPortY: 50,
            length: 1000,
          },
        },
        cols: 100,
        rows: 10,
        options: {},
        parser: {
          registerOscHandler: () => {},
        },
      }),
      fontManager: new MockObject(),
      xtermInternal: new MockObject({
        getActualCellDimensions: () => ({width: 9, height: 22}),
      }),
      searchAddon: new MockObject(),
      onVTKeystroke: new MockFunction(),
    };
    const testParams = {};
    for (const prop of ['term', 'fontManager', 'xtermInternal',
        'searchAddon']) {
      testParams[prop] = this.mocks[prop].proxy;
    }

    this.terminal = new XtermTerminal({
      storage: new lib.Storage.Memory(),
      profileId: 'test',
      testParams: /** @type {!XtermTerminalTestParams} */(testParams),
    });

    this.terminal.io.onVTKeystroke = this.mocks.onVTKeystroke.proxy;

    // Some hacking because we don't run the decorate() function. Maybe we
    // should just run it.
    this.terminal.container_ = /** @type {!Element} */({
      offsetWidth: 1000,
      offsetHeight: 500,
    });
    this.terminal.inited_ = true;
  });

  describe('updateFont_()', function() {
    it('updates font', async function() {
      const updateFontPromise = this.terminal.updateFont_('font one');
      assert.deepEqual(
          await this.mocks.fontManager.whenCalled('loadFont'),
          [['font one']]);
      assert.equal(this.mocks.term.baseObj.options.fontFamily, undefined);
      assert.isNotNull(this.terminal.pendingFont_);

      await updateFontPromise;
      assert.equal(this.mocks.term.baseObj.options.fontFamily, 'font one');
      assert.isNull(this.terminal.pendingFont_);
      await sleep(0);
    });

    it('refresh font when the font is the same', async function() {
      this.mocks.term.baseObj.options.fontFamily = 'font one';
      const updateFontPromise = this.terminal.updateFont_('font one');
      assert.deepEqual(
          await this.mocks.fontManager.whenCalled('loadFont'),
          [['font one']]);
      assert.equal(this.mocks.term.baseObj.options.fontFamily, 'font one');
      assert.isNotNull(this.terminal.pendingFont_);

      await updateFontPromise;
      // Note the extra space at the end.
      assert.equal(this.mocks.term.baseObj.options.fontFamily, 'font one ');
      assert.isNull(this.terminal.pendingFont_);
      await sleep(0);
    });

    it('aborts if pendingFont_ was changed', async function() {
      const updateFontPromise = this.terminal.updateFont_('font one');
      assert.deepEqual(
          await this.mocks.fontManager.whenCalled('loadFont'),
          [['font one']]);
      assert.equal(this.mocks.term.baseObj.options.fontFamily, undefined);
      assert.isNotNull(this.terminal.pendingFont_);

      this.terminal.pendingFont_ = 'font two';

      await updateFontPromise;
      assert.equal(this.mocks.term.baseObj.options.fontFamily, undefined);
      assert.equal(this.terminal.pendingFont_, 'font two');
      await sleep(0);
    });
  });

  describe('handleKeyEvent_', function() {
    it('keyDownHandlers_', async function() {
      const mockHandler = new MockFunction();
      const fakeEvent = {
        type: 'keydown',
        keyCode: 65,
        ctrlKey: true,
      };
      this.terminal.keyDownHandlers_.set(encodeKeyCombo(Modifier.Ctrl, 65),
          mockHandler.proxy);
      assert.isTrue(this.terminal.handleKeyEvent_(fakeEvent));
      const history = mockHandler.popHistory();
      assert.equal(history.length, 1);
      assert.equal(history[0][0], fakeEvent);

      assert.isTrue(this.terminal.handleKeyEvent_({...fakeEvent,
        type: 'keypress'}));
      assert.isEmpty(mockHandler.popHistory());

      assert.isFalse(this.terminal.handleKeyEvent_({...fakeEvent,
        shiftKey: true}));
      assert.isEmpty(mockHandler.popHistory());

      assert.isFalse(this.terminal.handleKeyEvent_({...fakeEvent,
        keyCode: 66}));
      assert.isEmpty(mockHandler.popHistory());

      assert.isFalse(this.terminal.handleKeyEvent_({...fakeEvent,
        ctrlKey: false}));
      assert.isEmpty(mockHandler.popHistory());
    });

    it('arrow keys and 6 pack keys', async function() {
      const check = (ev, handled, vtKeystroke) => {
        const mockPreventDefault = new MockFunction();
        const mockStopPropagation = new MockFunction();
        assert.equal(this.terminal.handleKeyEvent_({
          type: 'keydown',
          preventDefault: mockPreventDefault.proxy,
          stopPropagation: mockStopPropagation.proxy,
          ...ev,
        }), handled);
        const history = this.mocks.onVTKeystroke.popHistory();
        if (vtKeystroke) {
          assert.deepEqual(history, [[vtKeystroke]]);
        } else {
          assert.isEmpty(history);
        }
        assert.equal(mockPreventDefault.getHistory().length, handled ? 1 : 0);
        assert.equal(mockStopPropagation.getHistory().length,
            handled ? 1 : 0);
      };

      check({keyCode: keyCodes.UP}, false, null);
      check({keyCode: keyCodes.UP, shiftKey: true}, true, '\x1b[1;2A');
      check({keyCode: keyCodes.UP, altKey: true}, true, '\x1b[1;3A');
      check({keyCode: keyCodes.UP, shiftKey: true, altKey: true}, true,
          '\x1b[1;4A');

      check({keyCode: keyCodes.INSERT}, false, null);
      check({keyCode: keyCodes.INSERT, altKey: true}, true, '\x1b[2;3~');
      check({keyCode: keyCodes.INSERT, shiftKey: true, altKey: true}, true,
          '\x1b[2;4~');

      check({keyCode: keyCodes.HOME}, false, null);
      check({keyCode: keyCodes.HOME, altKey: true}, true, '\x1b[1;3H');
      check({keyCode: keyCodes.HOME, shiftKey: true, altKey: true}, true,
          '\x1b[1;4H');

      // Shift+HOME should scroll the page.
      assert.equal(this.mocks.term.getMethodHistory('scrollToTop').length, 0);
      check({keyCode: keyCodes.HOME, shiftKey: true}, true, null);
      assert.equal(this.mocks.term.getMethodHistory('scrollToTop').length, 1);

      // For non-keydown event, if a modifier key is depressed, we do nothing
      // but `handleKeyEvent_()` will return true to prevent xterm.js from
      // handling it.
      check({type: 'keypress', keyCode: keyCodes.HOME, altKey: true}, true,
          undefined);
      // If there is no modifiers, we still pass through it to xterm.js.
      check({type: 'keypress', keyCode: keyCodes.HOME}, false, null);
    });
  });


  it('selectCloestOffScreenChar_', function() {
    this.setBuffer = (viewportY, length) => {
      this.mocks.term.proxy.buffer = {
        active: {
          viewportY,
          length,
        },
      };
    };

    // Failed to select pass the top.
    this.setBuffer(0, 100);
    assert.isFalse(this.terminal.selectCloestOffScreenChar_(true));

    // Failed to select pass the bottom.
    this.setBuffer(0, 10);
    assert.isFalse(this.terminal.selectCloestOffScreenChar_(false));
    this.setBuffer(100, 110);
    assert.isFalse(this.terminal.selectCloestOffScreenChar_(false));

    // Select successfully.
    assert.isEmpty(this.mocks.term.popMethodHistory('select'));
    this.setBuffer(1, 100);
    assert.isTrue(this.terminal.selectCloestOffScreenChar_(true));
    assert.deepEqual(this.mocks.term.popMethodHistory('select'),
        [[99, 0, 1]]);
    this.setBuffer(10, 100);
    assert.isTrue(this.terminal.selectCloestOffScreenChar_(true));
    assert.deepEqual(this.mocks.term.popMethodHistory('select'),
        [[99, 9, 1]]);
    this.setBuffer(99, 110);
    assert.isTrue(this.terminal.selectCloestOffScreenChar_(false));
    assert.deepEqual(this.mocks.term.popMethodHistory('select'),
        [[0, 109, 1]]);
    this.setBuffer(50, 110);
    assert.isTrue(this.terminal.selectCloestOffScreenChar_(false));
    assert.deepEqual(this.mocks.term.popMethodHistory('select'),
        [[0, 60, 1]]);
  });

  it('searchInProgress_', async function() {
    assert.isFalse(this.terminal.searchInProgress_);
    this.terminal.onFindBarEvent_({
      target: {
        value: 'abc',
      },
      detail: {
        type: 'find',
        backward: false,
      },
    });
    assert.isTrue(this.terminal.searchInProgress_);
    this.mocks.searchAddon.getMethodHistory(
        'onDidChangeResults').slice(-1)[0][0](0, 0);
    assert.isFalse(this.terminal.searchInProgress_);
  });
});

describe('A11yButtons', () => {
  const ROWS = 5;

  beforeEach(function() {
    this.elem = document.createElement('div');
    this.elem.style.height = '500px';
    this.elem.style.width = '500px';
    document.body.appendChild(this.elem);

    this.terminal = new Terminal({cols: 80, rows: ROWS,
      allowProposedApi: true});
    this.htermA11yReaderMock = new MockObject();
    this.a11yButtons = new A11yButtons(this.terminal,
        /** @type {!hterm.AccessibilityReader} */(
            this.htermA11yReaderMock.proxy));

    this.terminal.open(this.elem);

    this.write = async (content) => {
      return new Promise((resolve) => this.terminal.write(content, resolve));
    };
  });

  afterEach(function() {
    this.terminal.dispose();
    document.body.removeChild(this.elem);
  });

  it('announceScreenContent_', async function() {
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['100% scrolled,']]);

    await this.write('hello');
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['100% scrolled,\nhello']]);

    await this.write('\r\nworld');
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['100% scrolled,\nhello\nworld']]);

    for (let i = 0; i < ROWS; ++i) {
      await this.write(`\r\n${i}`);
    }
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['100% scrolled,\n0\n1\n2\n3\n4']]);

    this.terminal.scrollLines(-1);
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['50% scrolled,\nworld\n0\n1\n2\n3']]);

    this.terminal.scrollLines(-1);
    this.a11yButtons.announceScreenContent_();
    assert.deepEqual(
        this.htermA11yReaderMock.popMethodHistory('assertiveAnnounce'),
        [['0% scrolled,\nhello\nworld\n0\n1\n2']]);
  });
});

describe('xterm.js reset sequences', () => {
  // Mirrors the reset sequences emitted by nassh's
  // CommandInstance.prototype.exit() and reconnect().
  const MOUSE_RESET_SEQ = '\x1b[?9;1000;1002;1003;1006;1016l';
  const RESET_SEQ = `${MOUSE_RESET_SEQ}\x1b[?1047l\x1b[!p`;

  beforeEach(function() {
    this.elem = document.createElement('div');
    this.elem.style.height = '500px';
    this.elem.style.width = '500px';
    document.body.appendChild(this.elem);

    this.terminal = new Terminal({cols: 80, rows: 10, allowProposedApi: true});
    this.terminal.open(this.elem);

    this.write = async (content) => {
      return new Promise((resolve) => this.terminal.write(content, resolve));
    };
  });

  afterEach(function() {
    this.terminal.dispose();
    document.body.removeChild(this.elem);
  });

  it('resets mouse tracking and alt screen while preserving normal buffer',
     async function() {
    await this.write('normal line 1\r\nnormal line 2');
    await this.write('\x1b[?1049h\x1b[?1003h\x1b[?1006halt screen');

    assert.equal(this.terminal.modes.mouseTrackingMode, 'any');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.alternate);

    // DECSTR alone does not reset mouse tracking or exit the alternate screen.
    await this.write('\x1b[!p');
    assert.equal(this.terminal.modes.mouseTrackingMode, 'any');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.alternate);

    // Explicit DECRST + DECSTR restores normal buffer and disables tracking.
    await this.write(RESET_SEQ);
    assert.equal(this.terminal.modes.mouseTrackingMode, 'none');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.normal);
    assert.equal(
        this.terminal.buffer.normal.getLine(0).translateToString(true),
        'normal line 1');
    assert.equal(
        this.terminal.buffer.normal.getLine(1).translateToString(true),
        'normal line 2');
  });

  it('resets all xterm.js mouse tracking protocols and encodings',
     async function() {
    const reports = [];
    this.terminal.onData((data) => {
      reports.push(data);
    });

    const modes = [
      ['\x1b[?9h', 'x10', null],
      ['\x1b[?1000h', 'vt200', null],
      ['\x1b[?1002h\x1b[?1006h', 'drag', 1006],
      ['\x1b[?1003h\x1b[?1016h', 'any', 1016],
    ];

    for (const [enableSeq, expectedMode, encodingMode] of modes) {
      await this.write(enableSeq);
      assert.equal(this.terminal.modes.mouseTrackingMode, expectedMode);

      if (encodingMode !== null) {
        reports.length = 0;
        await this.write(`\x1b[?${encodingMode}$p`);
        assert.deepEqual(reports, [`\x1b[?${encodingMode};1$y`]);
      }

      await this.write(RESET_SEQ);
      assert.equal(this.terminal.modes.mouseTrackingMode, 'none');

      if (encodingMode !== null) {
        reports.length = 0;
        await this.write(`\x1b[?${encodingMode}$p`);
        assert.deepEqual(reports, [`\x1b[?${encodingMode};2$y`]);
      }
    }
  });

  it('preserves cursor position on normal buffer when alt screen is inactive',
     async function() {
    await this.write('line 1\r\nline 2');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.normal);
    assert.equal(this.terminal.buffer.normal.cursorX, 6);
    assert.equal(this.terminal.buffer.normal.cursorY, 1);

    await this.write(RESET_SEQ);

    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.normal);
    assert.equal(this.terminal.buffer.normal.cursorX, 6);
    assert.equal(this.terminal.buffer.normal.cursorY, 1);
    assert.equal(
        this.terminal.buffer.normal.getLine(0).translateToString(true),
        'line 1');
    assert.equal(
        this.terminal.buffer.normal.getLine(1).translateToString(true),
        'line 2');
  });

  it('mouse-only reset disables tracking while keeping alt screen active',
     async function() {
    await this.write('\x1b[?1049h\x1b[?1003h\x1b[?1006halt content');
    assert.equal(this.terminal.modes.mouseTrackingMode, 'any');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.alternate);

    await this.write(MOUSE_RESET_SEQ);

    assert.equal(this.terminal.modes.mouseTrackingMode, 'none');
    assert.strictEqual(
        this.terminal.buffer.active,
        this.terminal.buffer.alternate);
    assert.equal(
        this.terminal.buffer.alternate.getLine(0).translateToString(true),
        'alt content');
  });
});
