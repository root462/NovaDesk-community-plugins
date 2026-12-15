// Pure conversion between plugin options and form values. Classic script: shared by the panel and the tests.
(function (root) {
  var RESERVED = ['--model', '--host', '--port', '--max-context', '--idle-release', '--api-key', '--model-dir',
    '--draft-model', '--mmproj', '--offline', '--language-only', '--no-webui'];

  function text(value) { return value === undefined || value === null ? '' : String(value); }

  function toForm(options) {
    options = options || {};
    return {
      mode: options.baseURL ? 'external' : 'managed',
      context: text(options.context),
      modelsDir: text(options.modelsDir),
      command: text(options.command),
      args: Array.isArray(options.args) ? options.args.join('\n') : '',
      idleMinutes: typeof options.idleMs === 'number' ? String(options.idleMs / 60000) : '',
      startupMinutes: typeof options.startupMs === 'number' ? String(options.startupMs / 60000) : '',
      baseURL: text(options.baseURL),
      model: text(options.model),
      vision: options.vision === true,
    };
  }

  // Returns { options } on success or { errors: { field: code } }. Cleared fields become null.
  function fromForm(form, current) {
    var errors = {};
    var next = Object.assign({}, current || {});
    function set(key, value) { next[key] = value === '' || value === undefined ? null : value; }

    var context = form.context.trim();
    if (context && !(/^\d+$/.test(context) && Number(context) >= 1024)) errors.context = 'context';
    set('context', context ? Number(context) : '');

    if (form.mode === 'external') {
      var url = form.baseURL.trim();
      try {
        var parsed = new URL(url);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') errors.baseURL = 'url';
      } catch (e) { errors.baseURL = 'url'; }
      if (!form.model.trim()) errors.model = 'required';
      set('baseURL', url);
      set('model', form.model.trim());
      next.vision = form.vision ? true : null;
    } else {
      // Fields of the other mode keep their saved values and are not validated.
      ['idleMinutes', 'startupMinutes'].forEach(function (field) {
        var value = form[field].trim();
        var number = Number(value);
        if (value && !(isFinite(number) && number > 0)) errors[field] = 'positive';
        set(field === 'idleMinutes' ? 'idleMs' : 'startupMs', value ? Math.round(number * 60000) : '');
      });

      set('modelsDir', form.modelsDir.trim());
      set('command', form.command.trim());
      var args = form.args.split('\n').map(function (line) { return line.trim(); }).filter(Boolean);
      for (var i = 0; i < args.length; i++) {
        var flag = args[i].split('=')[0];
        if (RESERVED.indexOf(flag) >= 0) { errors.args = 'reserved:' + flag; break; }
        if (args[i].charAt(0) === '-' && /\s/.test(args[i])) { errors.args = 'line'; break; }
      }
      set('args', args.length ? args : '');

      set('baseURL', '');
    }
    return Object.keys(errors).length ? { errors: errors } : { options: next };
  }

  root.SplashOptions = { toForm: toForm, fromForm: fromForm, RESERVED: RESERVED };
})(typeof window !== 'undefined' ? window : globalThis);
