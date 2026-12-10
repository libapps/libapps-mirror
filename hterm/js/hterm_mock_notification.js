// Copyright 2012 The ChromiumOS Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * Mock Notification class. See https://www.w3.org/TR/notifications/.
 *
 * This is a little funky because we use it to generate mock Notification
 * objects for overall mock runtime state.
 */
export class MockNotification {
  /**
   * @param {string} title
   * @param {!NotificationOptions=} opts
   */
  constructor(title, opts = {}) {
    this.title = title;
    this.body = opts.body || '';
    MockNotification.count++;
    MockNotification.lastCall = Object.assign({'title': title}, opts);
    MockNotification.calls.push(MockNotification.lastCall);
  }

  /** Close the notification. */
  close() {
    MockNotification.count--;
  }
}

// We are missing requestPermission(), because hterm doesn't call it if
// permission == 'granted'.
MockNotification.permission = 'granted';
MockNotification.count = 0;
MockNotification.lastCall = null;
MockNotification.calls = [];

/**
 * Handle for original Notification object.
 */
MockNotification.origNotification = Notification;

/**
 * Start the mock.
 *
 * All calls to Notification() will run through a new mock.
 *
 * @suppress {checkTypes}
 */
MockNotification.start = function() {
  MockNotification.count = 0;
  MockNotification.lastCall = null;
  MockNotification.calls = [];
  Notification = /** @type {*} */ (MockNotification);
};

/**
 * Stop the mock.
 *
 * Restore the original Notification().
 */
MockNotification.stop = function() {
  Notification = MockNotification.origNotification;
};
