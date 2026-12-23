/*
 * JS emulator library — vhdlcodes fork of TinyEMU js/lib.js
 * Copyright (c) 2017 Fabrice Bellard (original)
 * MIT License (see MIT-LICENSE.txt in the TinyEMU source release).
 *
 * Changes from upstream 2019-12-21, for Emscripten 6 + Web Worker use:
 *  - No DOM access (runs in a worker); console/framebuffer/network/file
 *    events are forwarded to callbacks the worker installs on Module:
 *    Module.onConsole(Uint8Array), Module.consoleSize = [cols, rows],
 *    Module.onFramebuffer({x,y,w,h,data}), Module.onNetPacket(Uint8Array),
 *    Module.onExportFile(name, Uint8Array), Module.onDownloading(bool).
 *  - emscripten_async_wget3_data serves bytes from Module.riscvFiles
 *    (a Map/object of url -> Uint8Array preloaded by the page with
 *    progress + Cache Storage) and falls back to fetch() otherwise.
 *    Callbacks are invoked through the C helpers _wget_invoke /
 *    _wget_invoke_err added to jsemu.c (dynCall no longer exists).
 *  - Pointer_stringify / Runtime.dynCall / Browser.wgetRequests removed.
 */
mergeInto(LibraryManager.library, {
    console_write: function(opaque, buf, len)
    {
        if (Module.onConsole)
            Module.onConsole(HEAPU8.slice(buf, buf + len));
    },

    console_get_size: function(pw, ph)
    {
        var r = Module.consoleSize || [80, 25];
        HEAPU32[pw >> 2] = r[0];
        HEAPU32[ph >> 2] = r[1];
    },

    fs_export_file: function(filename, buf, buf_len)
    {
        if (Module.onExportFile)
            Module.onExportFile(UTF8ToString(filename),
                                HEAPU8.slice(buf, buf + buf_len));
    },

    emscripten_async_wget3_data__deps: ['$UTF8ToString'],
    emscripten_async_wget3_data: function(url, request, user, password, post_data, post_data_len, arg, free, onload, onerror, onprogress) {
        var _url = UTF8ToString(url);
        var handle = (Module._wgetHandle = (Module._wgetHandle || 0) + 1);
        var done = function(bytes) {
            var buffer = _malloc(bytes.length || 1);
            HEAPU8.set(bytes, buffer);
            _wget_invoke(onload, handle, arg, buffer, bytes.length);
            if (free) _free(buffer);
        };
        var fail = function(status) {
            if (onerror) _wget_invoke_err(onerror, handle, arg, status || 404);
        };
        var pre = Module.riscvFiles &&
            (Module.riscvFiles[_url] ||
             Module.riscvFiles[_url.split('/').pop()]);
        if (pre) {
            /* Async like a real fetch: C state machines expect the
             * callback after this call returns. */
            setTimeout(function() { done(pre); }, 0);
            return handle;
        }
        var init = { method: UTF8ToString(request) || 'GET' };
        if (init.method === 'POST' && post_data_len > 0)
            init.body = HEAPU8.slice(post_data, post_data + post_data_len);
        /* Lazy static-file loading with Cache Storage: rootfs blocks
         * stream in on first touch and are cached for later boots.
         * .gz files are stored compressed and inflated here. */
        var load = function() {
            if (init.method !== 'GET' || typeof caches === 'undefined')
                return fetch(_url, init);
            return caches.open('vhdlcodes-riscv-v1').then(function(cache) {
                return cache.match(_url).then(function(hit) {
                    if (hit) return hit;
                    return fetch(_url, init).then(function(r) {
                        if (r.ok) cache.put(_url, r.clone());
                        return r;
                    });
                });
            }).catch(function() { return fetch(_url, init); });
        };
        load().then(function(r) {
            if (!r.ok) { fail(r.status); return null; }
            return r.arrayBuffer();
        }).then(function(ab) {
            if (!ab) return;
            if (_url.slice(-3) === '.gz' &&
                typeof DecompressionStream !== 'undefined') {
                var ds = new DecompressionStream('gzip');
                return new Response(new Blob([ab]).stream().pipeThrough(ds))
                    .arrayBuffer().then(function(raw) {
                        done(new Uint8Array(raw));
                    });
            }
            done(new Uint8Array(ab));
        }).catch(function() { fail(0); });
        return handle;
    },

    fs_wget_update_downloading: function(flag)
    {
        if (Module.onDownloading) Module.onDownloading(Boolean(flag));
    },

    fb_refresh: function(opaque, data, x, y, w, h, stride)
    {
        if (!Module.onFramebuffer) return;
        var out = new Uint8ClampedArray(w * h * 4);
        for (var i = 0; i < h; i++) {
            var src = data + i * stride;
            for (var j = 0; j < w; j++) {
                var v = HEAPU32[(src >> 2) + j];
                var d = (i * w + j) * 4;
                out[d] = (v >> 16) & 0xff;
                out[d + 1] = (v >> 8) & 0xff;
                out[d + 2] = v & 0xff;
                out[d + 3] = 0xff;
            }
        }
        Module.onFramebuffer({ x: x, y: y, w: w, h: h, data: out });
    },

    net_recv_packet: function(bs, buf, buf_len)
    {
        if (Module.onNetPacket)
            Module.onNetPacket(HEAPU8.slice(buf, buf + buf_len));
    },

    /* file buffer API (unchanged semantics from upstream) */
    file_buffer_get_new_handle: function()
    {
        var h;
        if (typeof Module.fbuf_table == "undefined") {
            Module.fbuf_table = new Object();
            Module.fbuf_next_handle = 1;
        }
        for(;;) {
            h = Module.fbuf_next_handle;
            Module.fbuf_next_handle++;
            if (Module.fbuf_next_handle == 0x80000000)
                Module.fbuf_next_handle = 1;
            if (typeof Module.fbuf_table[h] == "undefined") {
                return h;
            }
        }
    },

    file_buffer_init: function(bs)
    {
        HEAPU32[bs >> 2] = 0;
        HEAPU32[(bs + 4) >> 2] = 0;
    },

    file_buffer_resize__deps: ['file_buffer_get_new_handle'],
    file_buffer_resize: function(bs, new_size)
    {
        var h, size, new_data, size1, i, data;
        h = HEAPU32[bs >> 2];
        size = HEAPU32[(bs + 4) >> 2];
        if (new_size == 0) {
            if (h != 0) {
                delete Module.fbuf_table[h];
                h = 0;
            }
        } else if (size == 0) {
            h = _file_buffer_get_new_handle();
            new_data = new Uint8Array(new_size);
            Module.fbuf_table[h] = new_data;
        } else if (size != new_size) {
            data = Module.fbuf_table[h];
            new_data = new Uint8Array(new_size);
            if (new_size > size) {
                new_data.set(data, 0);
            } else {
                for(i = 0; i < new_size; i = (i + 1) | 0)
                    new_data[i] = data[i];
            }
            Module.fbuf_table[h] = new_data;
        }
        HEAPU32[bs >> 2] = h;
        HEAPU32[(bs + 4) >> 2] = new_size;
        return 0;
    },

    file_buffer_reset: function(bs)
    {
        _file_buffer_resize(bs, 0);
        _file_buffer_init(bs);
    },

    file_buffer_write: function(bs, offset, buf, size)
    {
        var h, data, i;
        h = HEAPU32[bs >> 2];
        if (h) {
            data = Module.fbuf_table[h];
            for(i = 0; i < size; i = (i + 1) | 0) {
                data[offset + i] = HEAPU8[buf + i];
            }
        }
    },

    file_buffer_read: function(bs, offset, buf, size)
    {
        var h, data, i;
        h = HEAPU32[bs >> 2];
        if (h) {
            data = Module.fbuf_table[h];
            for(i = 0; i < size; i = (i + 1) | 0) {
                HEAPU8[buf + i] = data[offset + i];
            }
        }
    },

    file_buffer_set: function(bs, offset, val, size)
    {
        var h, data, i;
        h = HEAPU32[bs >> 2];
        if (h) {
            data = Module.fbuf_table[h];
            for(i = 0; i < size; i = (i + 1) | 0) {
                data[offset + i] = val;
            }
        }
    },
});
