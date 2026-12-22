# Translations

The project has translations for many languages.
This covers all the details of that process for people.

For a general overview of localizing code, see the [Chrome i18n] documentation.
We won't cover general Chrome/web platform logic here.

For Googlers, see the [Translation Console Overview].

[TOC]

## Overview

The nassh & hterm code use `localize` & `hterm.msg` to lookup messages.

The [en/messages.json] file contains all the original messages.
We maintain this file directly in this repository.

The [en/messages.json] file is periodically & automatically copied to internal
Google systems (using [copybara]) into the [hterm_messages] directory.
CLs will be generated that developers have to manually approve, but everything
else is automatic.

It is periodically & automatically imported into the [Translation Console] by
converting the [messages.json] format to [XMB] (XML Message Bundle) under the
[transconsole/xtb] tree (see [en.xmb]).
Then it is automatically flagged for translation updates.
Developers do not need to trigger this flow.

Translations are periodically & automatically exported internally using the
[XTB] (XML Translation Bundle) format under the [transconsole/xtb] tree.
Developers do not need to trigger this flow.

Finally, the [XTB] files are periodically & automatically converted back into
[messages.json] files via [//security/nassh/translations/] and copied back into
this repository (using [copybara]).
CLs will be generated that developers have to manually approve, but everything
else is automatic.

Sometimes, usually when new messages are added, translators will ask for
clarification and [file localization queries].
The Google l10n team will triage & assign to Googlers as needed.
Googlers will then address feedback & update the [en/messages.json] or answer
their questions directly as makes sense.

## Translating HTML

When writing HTML pages, use the `i18n` attribute on elements, and then
[lib.MessageManager.processI18nAttribute] API will take care of inserting
the right translations at runtime.

## Updating Translations {#updating-translations}

Translation updates are automated via [copybara] (configured in `copy.bara.sky`
under [hterm_messages]).
It runs daily to build the [messages.json] files via
[//security/nassh/translations/] (which strips untranslated strings) and uploads
Gerrit CLs to this repository for developers to review & submit.

For Googlers managing the translation pipeline:

*   Check on the current status of translations by looking at [tc/nassh].
    *   The [View Translation Percentage] page gives an overview.
    *   We don't need 100% coverage before refreshing/importing messages as
        `export.py` in [//security/nassh/translations/] filters out untranslated
        strings automatically.
*   When adding or removing supported locales, update the locale list in `BUILD`
    under [//security/nassh/translations/] to match [tc/nassh].
*   Run `blaze test //security/nassh/translations:all` to verify the full cycle
    (including `msg_roundtrip_test` and `export_test`).
    *   This generates [en.xmb] from [hterm_messages], builds the translated
        [messages.json] files, and runs the export filtering tests.

See the [Translation Console] page for more details.

## FAQ

### Do I have to translate messages myself?

Nope, we don't write any of the translations ourselves.
We only maintain the [en/messages.json] source messages.
Everything is handled for developers.

### How do I fix a translation?

We accept [bug reports][new-bug] for bad translations, but we don't accept
changes from contributors as they'll be automatically overwritten.

So feel free to [file bugs][new-bug] for us, and we'll take care of sending
that feedback to our translators for fixing things.

For Googlers, at this point the process is:
*   Go to the project's [messages list].
*   Find the string that needs fixing.
    *   Click the message id to open the message-specific page.
*   Find the language that needs updating.
    *   Click the language name to open the language-specific page.
*   Find the "Make a suggestion" link at the bottom.
*   Fill out the form details and submit it.
    *   Include the original report (bug or forums) if available.


[new-bug]: https://hterm.org/x/ssh/newbug
[Chrome i18n]: https://developer.chrome.com/extensions/i18n
[copybara]: https://github.com/google/copybara
[hterm_messages]: http://source/piper///depot/google3/third_party/javascript/hterm_messages/
[en/messages.json]: ../_locales/en/messages.json
[en.xmb]: http://source/piper///depot/google3/googledata/transconsole/xtb/nassh/en.xmb
[file localization queries]: http://b/issues?q=componentid:425688%20status:open%201522709
[lib.MessageManager.processI18nAttribute]: /libdot/js/lib_message_manager.js
[messages.json]: https://developer.chrome.com/extensions/i18n-messages
[messages list]: http://tc/btviewer/searchresult?ProjectsSelected=nassh
[tc/nassh]: http://tc/project/edit?id=nassh
[transconsole/xtb]: http://source/piper///depot/google3/googledata/transconsole/xtb/nassh/
[Translation Console]: http://tc/
[Translation Console Overview]: http://go/transconsole
[View Translation Percentage]: http://tc/btviewer/translationPercentage?project=nassh
[XMB]: http://cldr.unicode.org/development/development-process/design-proposals/xmb
[XTB]: http://cldr.unicode.org/development/development-process/design-proposals/xmb
[//security/nassh/translations/]: http://source/piper///depot/google3/security/nassh/translations/
