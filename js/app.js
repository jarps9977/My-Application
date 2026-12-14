(function ($) {
  'use strict';

  /* pdf.worker.min.js (loaded by loadHeavyLibs) registers window.pdfjsWorker, which pdf.js uses
     as an in-page "fake worker" — a cross-origin `new Worker(url)` throws
     a SecurityError, so we deliberately skip GlobalWorkerOptions.workerSrc. */

  /* Saving files works differently depending on where this page runs:
     - Inside a Claude Artifact, window.claude.use('downloads') is the only
       way to hand a file to the viewer, and it requires one explicit accept
       per file — there's no batched multi-file call.
     - Deployed standalone (a normal URL opened in Safari/Chrome), the page
       can use ordinary web APIs instead: plain <a download> blob links work
       for everything without any per-file confirmation UI of our own. */
  var CLAUDE_MODE = !!(window.claude && typeof window.claude.use === 'function');
  var claudeDownloads = null;
  if (CLAUDE_MODE) {
    window.claude.use('downloads').then(function (api) {
      claudeDownloads = api;
      if (!api) $('#downloads-hint').css('display', 'flex');
    }).catch(function () {
      $('#downloads-hint').css('display', 'flex');
    });
  }

  function triggerBlobDownload(filename, blob) {
    var url = URL.createObjectURL(blob);
    var $a = $('<a>').attr({ href: url, download: filename }).appendTo('body');
    $a[0].click();
    $a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  var state = { pdf: null };

  // ---------- View navigation ----------
  var $viewHome = $('#view-home');
  var $viewPdf = $('#view-pdf');
  var $viewGallery = $('#view-gallery');
  var $viewMerge = $(); // populated once views/merge.html is fetched and mounted
  var $viewSplit = $(); // populated once views/split.html is fetched and mounted
  var $viewConvertFiles = $(); // populated once views/convert-files.html is fetched and mounted
  var $viewTextGen = $(); // populated once views/text-gen.html is fetched and mounted
  var $viewTestFile = $(); // populated once views/test-file.html is fetched and mounted
  var $viewVideoConvert = $(); // populated once views/video-convert.html is fetched and mounted
  var $viewFileResize = $(); // populated once views/file-resize.html is fetched and mounted
  var $viewFileEncrypt = $(); // populated once views/file-encrypt.html is fetched and mounted
  var $viewFileDecrypt = $(); // populated once views/file-decrypt.html is fetched and mounted
  var $viewOcr = $(); // populated once views/ocr.html is fetched and mounted
  var $viewTextCompare = $(); // populated once views/text-compare.html is fetched and mounted
  var $viewDbCompare = $(); // populated once views/db-compare.html is fetched and mounted
  var $viewBrickBreaker = $(); // populated once views/brick-breaker.html is fetched and mounted
  var $viewSpotDifference = $(); // populated once views/spot-difference.html is fetched and mounted
  var $viewImageCompress = $(); // populated once views/image-compress.html is fetched and mounted
  var $viewUpscale = $(); // populated once views/upscale.html is fetched and mounted
  var $viewHtmlPreview = $(); // populated once views/html-preview.html is fetched and mounted
  var $viewConvertCase = $(); // populated once views/convert-case.html is fetched and mounted
  var $viewCodeFormat = $(); // populated once views/code-format.html is fetched and mounted
  var $viewJsonFormat = $(); // populated once views/json-format.html is fetched and mounted
  var $viewColorPicker = $(); // populated once views/color-picker.html is fetched and mounted
  var $viewVideoCompress = $(); // populated once views/video-compress.html is fetched and mounted
  function openView($view) {
    $viewHome.attr('hidden', true);
    $viewPdf.attr('hidden', true);
    $viewMerge.attr('hidden', true);
    $viewSplit.attr('hidden', true);
    $viewConvertFiles.attr('hidden', true);
    $viewTextGen.attr('hidden', true);
    $viewTestFile.attr('hidden', true);
    $viewVideoConvert.attr('hidden', true);
    $viewFileResize.attr('hidden', true);
    $viewFileEncrypt.attr('hidden', true);
    $viewFileDecrypt.attr('hidden', true);
    $viewOcr.attr('hidden', true);
    $viewTextCompare.attr('hidden', true);
    $viewDbCompare.attr('hidden', true);
    $viewBrickBreaker.attr('hidden', true);
    $viewSpotDifference.attr('hidden', true);
    $viewImageCompress.attr('hidden', true);
    $viewUpscale.attr('hidden', true);
    $viewHtmlPreview.attr('hidden', true);
    $viewConvertCase.attr('hidden', true);
    $viewCodeFormat.attr('hidden', true);
    $viewJsonFormat.attr('hidden', true);
    $viewColorPicker.attr('hidden', true);
    $viewVideoCompress.attr('hidden', true);
    // Side-by-side views need more width than the 640px tool column.
    $('.app').toggleClass('app-wide', $view.is($viewConvertCase) || $view.is($viewColorPicker) || $view.is($viewSpotDifference))
      .toggleClass('app-full', $view.is($viewHtmlPreview) || $view.is($viewCodeFormat) || $view.is($viewJsonFormat) || $view.is($viewTextCompare) || $view.is($viewDbCompare) || $view.is($viewOcr) || $view.is($viewTextGen) || $view.is($viewUpscale))
      .toggleClass('app-flush', $view.is($viewOcr) || $view.is($viewTextGen));
    $view.removeAttr('hidden');
    loadHeavyLibs();
  }
  $('#btn-back').on('click', function () {
    $viewPdf.attr('hidden', true);
    $viewHome.removeAttr('hidden');
  });

  // Views are fetched on first use (tile hover/click) instead of all at startup.
  // Returns a jQuery-promise-compatible object: $.when() calls .promise(),
  // which starts the request once; .done/.fail handlers are queued until then.
  function lazyView(url) {
    var doneFns = [], failFns = [], req = null;
    var api = {
      done: function (fn) { doneFns.push(fn); return api; },
      fail: function (fn) { failFns.push(fn); return api; },
      promise: function () {
        if (!req) {
          req = $.Deferred();
          doneFns.forEach(function (fn) { req.done(fn); });
          failFns.forEach(function (fn) { req.fail(fn); });
          // no-cache revalidates via ETag, so a new deploy shows up without waiting out max-age.
          fetch(url, { cache: 'no-cache' })
            .then(function (res) {
              if (!res.ok) throw new Error('HTTP ' + res.status);
              return res.text();
            })
            .then(function (html) { req.resolve(html); }, function (err) { req.reject(err); });
        }
        return req.promise();
      }
    };
    return api;
  }

  // Heavy third-party libs (pdf.js, pdf-lib, SheetJS, ...) are only needed
  // inside tools, so they load when a tool is opened or hovered, not on the home page.
  var HEAVY_LIBS = [
    ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'],
    ['https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js', 'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2'],
    ['https://cdn.jsdelivr.net/npm/@cantoo/pdf-lib@2.11.0/dist/pdf-lib.min.js', 'sha384-BcRbGROz3cx4LSKcOw2L5YxAxiJPWIEmXRMrYbXu87aSiU5uMQ4qB9v8FEjrBhhq'],
    ['https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.2/jszip.min.js', 'sha384-DdGlNq+wVXAn83gXqwyeFHB7iyXy6L0rLrNzgDmhKWPjiJLg9vj6qosYmZmkMfQ+'],
    // SheetJS stopped publishing to npm at 0.18.5; patched builds (CVE-2023-30533, CVE-2024-22363) are on cdn.sheetjs.com only.
    ['https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT'],
    ['https://cdn.jsdelivr.net/npm/jspdf@3.0.2/dist/jspdf.umd.min.js', 'sha384-fvFW9AAfcCE7wIsK/ErPRGXVSLNry5/73SGUR99vWirWWKfgKuhavqMAqMVTSAnk'],
    ['https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', 'sha384-ZZ1pncU3bQe8y31yfZdMFdSpttDoPmOZg2wguVK9almUodir1PghgT0eY7Mrty8H']
  ];
  var heavyLibsPromise = null;
  function loadHeavyLibs() {
    if (heavyLibsPromise) return heavyLibsPromise;
    heavyLibsPromise = Promise.all(HEAVY_LIBS.map(function (lib) {
      return new Promise(function (resolve) {
        var s = document.createElement('script');
        s.src = lib[0];
        s.integrity = lib[1];
        s.crossOrigin = 'anonymous';
        s.async = false; // keep execution order (pdf.js before its worker)
        s.onload = s.onerror = function () { resolve(); };
        document.head.appendChild(s);
      });
    }));
    return heavyLibsPromise;
  }

  // The "merge PDF" view's markup lives in views/merge.html instead of being
  // inlined in index.html — fetched once, mounted over #view-merge-mount,
  // then wired up (its elements don't exist until this resolves, so the
  // merge tile's click handler awaits this promise before opening the view).
  var mergeViewReady = lazyView('views/merge.html').done(function (html) {
    $('#view-merge-mount').replaceWith(html);
    $viewMerge = $('#view-merge');
    $('#btn-merge-back').on('click', function () {
      $viewMerge.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initMergeView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/merge.html ได้');
  });

  // Same fetch-and-mount pattern for the "split PDF" view (views/split.html).
  var splitViewReady = lazyView('views/split.html').done(function (html) {
    $('#view-split-mount').replaceWith(html);
    $viewSplit = $('#view-split');
    $('#btn-split-back').on('click', function () {
      $viewSplit.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initSplitView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/split.html ได้');
  });

  // Same fetch-and-mount pattern for the "convert files" view
  // (views/convert-files.html).
  var convertFilesViewApi = null;
  var convertFilesViewReady = lazyView('views/convert-files.html').done(function (html) {
    $('#view-convert-files-mount').replaceWith(html);
    $viewConvertFiles = $('#view-convert-files');
    $('#btn-convert-files-back').on('click', function () {
      $viewConvertFiles.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    convertFilesViewApi = initConvertFilesView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/convert-files.html ได้');
  });

  // Same fetch-and-mount pattern for the "text generator" view
  // (views/text-gen.html).
  var textGenViewReady = lazyView('views/text-gen.html').done(function (html) {
    $('#view-text-gen-mount').replaceWith(html);
    $viewTextGen = $('#view-text-gen');
    $('#btn-text-gen-back').on('click', function () {
      $viewTextGen.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initTextGenView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/text-gen.html ได้');
  });

  // Same fetch-and-mount pattern for the "test file generator" view
  // (views/test-file.html).
  var testFileViewReady = lazyView('views/test-file.html').done(function (html) {
    $('#view-test-file-mount').replaceWith(html);
    $viewTestFile = $('#view-test-file');
    $('#btn-test-file-back').on('click', function () {
      $viewTestFile.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initTestFileView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/test-file.html ได้');
  });

  // Same fetch-and-mount pattern for the "video convert" view
  // (views/video-convert.html).
  var videoConvertViewReady = lazyView('views/video-convert.html').done(function (html) {
    $('#view-video-convert-mount').replaceWith(html);
    $viewVideoConvert = $('#view-video-convert');
    $('#btn-video-convert-back').on('click', function () {
      $viewVideoConvert.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initVideoConvertView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/video-convert.html ได้');
  });

  // Same fetch-and-mount pattern for the "video compress" view
  // (views/video-compress.html).
  var videoCompressViewReady = lazyView('views/video-compress.html').done(function (html) {
    $('#view-video-compress-mount').replaceWith(html);
    $viewVideoCompress = $('#view-video-compress');
    $('#btn-video-compress-back').on('click', function () {
      $viewVideoCompress.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initVideoCompressView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/video-compress.html ได้');
  });

  // Same fetch-and-mount pattern for the "file resize" view
  // (views/file-resize.html).
  var fileResizeViewReady = lazyView('views/file-resize.html').done(function (html) {
    $('#view-file-resize-mount').replaceWith(html);
    $viewFileResize = $('#view-file-resize');
    $('#btn-file-resize-back').on('click', function () {
      $viewFileResize.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initFileResizeView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/file-resize.html ได้');
  });

  // Same fetch-and-mount pattern for the "file encrypt" view
  // (views/file-encrypt.html).
  var fileEncryptViewReady = lazyView('views/file-encrypt.html').done(function (html) {
    $('#view-file-encrypt-mount').replaceWith(html);
    $viewFileEncrypt = $('#view-file-encrypt');
    $('#btn-file-encrypt-back').on('click', function () {
      $viewFileEncrypt.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initFileEncryptView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/file-encrypt.html ได้');
  });

  // Same fetch-and-mount pattern for the "file decrypt" view
  // (views/file-decrypt.html).
  var fileDecryptViewReady = lazyView('views/file-decrypt.html').done(function (html) {
    $('#view-file-decrypt-mount').replaceWith(html);
    $viewFileDecrypt = $('#view-file-decrypt');
    $('#btn-file-decrypt-back').on('click', function () {
      $viewFileDecrypt.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initFileDecryptView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/file-decrypt.html ได้');
  });

  // Same fetch-and-mount pattern for the "OCR" view (views/ocr.html).
  var ocrViewReady = lazyView('views/ocr.html').done(function (html) {
    $('#view-ocr-mount').replaceWith(html);
    $viewOcr = $('#view-ocr');
    $('#btn-ocr-back').on('click', function () {
      $viewOcr.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initOcrView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/ocr.html ได้');
  });

  // Same fetch-and-mount pattern for the "text compare" view
  // (views/text-compare.html).
  var textCompareViewReady = lazyView('views/text-compare.html').done(function (html) {
    $('#view-text-compare-mount').replaceWith(html);
    $viewTextCompare = $('#view-text-compare');
    $('#btn-text-compare-back').on('click', function () {
      $viewTextCompare.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initTextCompareView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/text-compare.html ได้');
  });

  // Same fetch-and-mount pattern for the "database compare" view
  // (views/db-compare.html).
  var dbCompareViewReady = lazyView('views/db-compare.html').done(function (html) {
    $('#view-db-compare-mount').replaceWith(html);
    $viewDbCompare = $('#view-db-compare');
    $('#btn-db-compare-back').on('click', function () {
      $viewDbCompare.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initDbCompareView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/db-compare.html ได้');
  });

  // Same fetch-and-mount pattern for the "brick breaker" game view
  // (views/brick-breaker.html).
  var brickBreakerViewReady = lazyView('views/brick-breaker.html').done(function (html) {
    $('#view-brick-breaker-mount').replaceWith(html);
    $viewBrickBreaker = $('#view-brick-breaker');
    $('#btn-brick-breaker-back').on('click', function () {
      $viewBrickBreaker.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initBrickBreakerView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/brick-breaker.html ได้');
  });

  // Same fetch-and-mount pattern for the "spot the difference" game view
  // (views/spot-difference.html).
  var spotDifferenceViewReady = lazyView('views/spot-difference.html').done(function (html) {
    $('#view-spot-difference-mount').replaceWith(html);
    $viewSpotDifference = $('#view-spot-difference');
    $('#btn-spot-difference-back').on('click', function () {
      $viewSpotDifference.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initSpotDifferenceView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/spot-difference.html ได้');
  });

  // Same fetch-and-mount pattern for the "image compress" view
  // (views/image-compress.html).
  var imageCompressViewReady = lazyView('views/image-compress.html').done(function (html) {
    $('#view-image-compress-mount').replaceWith(html);
    $viewImageCompress = $('#view-image-compress');
    $('#btn-image-compress-back').on('click', function () {
      $viewImageCompress.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initImageCompressView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/image-compress.html ได้');
  });

  // Same fetch-and-mount pattern for the "AI upscale" view
  // (views/upscale.html).
  var upscaleViewReady = lazyView('views/upscale.html').done(function (html) {
    $('#view-upscale-mount').replaceWith(html);
    $viewUpscale = $('#view-upscale');
    $('#btn-upscale-back').on('click', function () {
      $viewUpscale.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initUpscaleView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/upscale.html ได้');
  });

  // Same fetch-and-mount pattern for the "HTML preview" view
  // (views/html-preview.html).
  var htmlPreviewViewReady = lazyView('views/html-preview.html').done(function (html) {
    $('#view-html-preview-mount').replaceWith(html);
    $viewHtmlPreview = $('#view-html-preview');
    $('#btn-html-preview-back').on('click', function () {
      $viewHtmlPreview.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initHtmlPreviewView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/html-preview.html ได้');
  });

  // Same fetch-and-mount pattern for the "convert case" view
  // (views/convert-case.html).
  var convertCaseViewReady = lazyView('views/convert-case.html').done(function (html) {
    $('#view-convert-case-mount').replaceWith(html);
    $viewConvertCase = $('#view-convert-case');
    $('#btn-convert-case-back').on('click', function () {
      $viewConvertCase.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initConvertCaseView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/convert-case.html ได้');
  });

  // Same fetch-and-mount pattern for the "code format" view
  // (views/code-format.html).
  var codeFormatViewReady = lazyView('views/code-format.html').done(function (html) {
    $('#view-code-format-mount').replaceWith(html);
    $viewCodeFormat = $('#view-code-format');
    $('#btn-code-format-back').on('click', function () {
      $viewCodeFormat.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initCodeFormatView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/code-format.html ได้');
  });

  // Same fetch-and-mount pattern for the "JSON formatter" view
  // (views/json-format.html).
  var jsonFormatViewReady = lazyView('views/json-format.html').done(function (html) {
    $('#view-json-format-mount').replaceWith(html);
    $viewJsonFormat = $('#view-json-format');
    $('#btn-json-format-back').on('click', function () {
      $viewJsonFormat.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initJsonFormatView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/json-format.html ได้');
  });

  // Same fetch-and-mount pattern for the "color picker" view
  // (views/color-picker.html).
  var colorPickerViewReady = lazyView('views/color-picker.html').done(function (html) {
    $('#view-color-picker-mount').replaceWith(html);
    $viewColorPicker = $('#view-color-picker');
    $('#btn-color-picker-back').on('click', function () {
      $viewColorPicker.attr('hidden', true);
      $viewHome.removeAttr('hidden');
    });
    initColorPickerView();
  }).fail(function () {
    console.error('ไม่สามารถโหลด views/color-picker.html ได้');
  });

  // ---------- Category tiles ----------
  // Each tool's home tile now carries only an icon + short bold label (no
  // description, no status tag) — disabled tools are still distinguished
  // visually (dimmed, non-interactive).
  var TOOLS = [
    { id: 'convert', label: 'แปลง PDF เป็นรูปภาพ', desc: 'แยกภาพจากไฟล์ PDF อย่างง่าย', enabled: true, img: 'assets/pdf-to-image.webp', cats: ['pdf', 'image', 'convert'] },
    { id: 'split', label: 'แยกไฟล์ PDF', desc: 'แยกหน้า PDF เป็นหลายไฟล์', enabled: true, img: 'assets/split-pdf.webp', cats: ['pdf'] },
    { id: 'merge', label: 'รวมไฟล์ PDF', desc: 'รวมหลายไฟล์เป็นไฟล์เดียว', enabled: true, img: 'assets/merge-pdf.webp', cats: ['pdf'] },
    { id: 'convert-files', label: 'แปลงไฟล์', desc: 'แปลงไฟล์ได้หลากหลายรูปแบบ', enabled: true, img: 'assets/convert-file.webp', cats: ['convert'] },
    { id: 'video-convert', label: 'แปลงวิดีโอ', desc: 'แปลงวิดีโอไปมาระหว่างฟอร์แมต', enabled: true, img: 'assets/convert-video.webp', cats: ['convert'] },
    { id: 'video-compress', label: 'ลดขนาดวิดีโอ', desc: 'บีบอัดวิดีโอให้เล็กลง ความละเอียดเท่าเดิม', enabled: true, img: 'assets/compress-video.webp', cats: ['convert', 'file'] },
    { id: 'text-gen', label: 'สร้างข้อความ', desc: 'สร้างและแก้ไขข้อความออนไลน์', enabled: true, img: 'assets/create-text.webp', cats: ['text'] },
    { id: 'convert-case', label: 'แปลงตัวพิมพ์', desc: 'เปลี่ยนตัวพิมพ์เล็ก/ใหญ่ เช่น UPPER, Title Case', enabled: true, img: 'assets/convert-case.webp', cats: ['text'] },
    { id: 'html-preview', label: 'พรีวิว HTML', desc: 'ดูผลลัพธ์ HTML ทันที พร้อมจัดรูปแบบโค้ด', enabled: true, img: 'assets/html-preview.webp', cats: ['text'] },
    { id: 'code-format', label: 'จัดรูปแบบโค้ด', desc: 'Beautify HTML, CSS, JavaScript, JSON และจัดรูปแบบ SQL', enabled: true, img: 'assets/format-code.webp', cats: ['text'] },
    { id: 'json-format', label: 'JSON Formatter', desc: 'Beautify / Minify JSON และแปลง JSON เป็นตาราง', enabled: true, img: 'assets/json-formatter.webp', cats: ['text', 'convert'] },
    { id: 'text-compare', label: 'เปรียบเทียบข้อความ', desc: 'หาจุดที่ต่างกันระหว่างข้อความสองชุด', enabled: true, img: 'assets/compare-text.webp', cats: ['text'] },
    { id: 'db-compare', label: 'เปรียบเทียบฐานข้อมูล For SQL Server', desc: 'หาตาราง/คอลัมน์ใหม่ แล้วสร้าง script CREATE / ALTER', enabled: true, img: 'assets/sql-compare.webp', cats: ['text'] },
    { id: 'test-file', label: 'สร้างไฟล์ทดสอบ', desc: 'สร้างไฟล์ตัวอย่างสำหรับทดสอบ', enabled: true, img: 'assets/create-test.webp', cats: ['file'] },
    { id: 'file-resize', label: 'ปรับขนาดไฟล์', desc: 'เพิ่มหรือลดขนาดไฟล์ตามที่กำหนด', enabled: true, img: 'assets/resize-file.webp', cats: ['file'] },
    { id: 'file-encrypt', label: 'เข้ารหัสไฟล์', desc: 'ใส่รหัสผ่านป้องกันไฟล์', enabled: true, img: 'assets/protect-file.webp', cats: ['security'] },
    { id: 'file-decrypt', label: 'ถอดรหัสไฟล์', desc: 'ปลดรหัสผ่านไฟล์ด้วยรหัสที่ถูกต้อง', enabled: true, img: 'assets/unlock-file.webp', cats: ['security'] },
    { id: 'compress', label: 'บีบอัดรูปภาพ', desc: 'ลดขนาดไฟล์รูปภาพ แบบไม่เสียคุณภาพ', enabled: true, img: 'assets/compress-image.webp', cats: ['image'] },
    { id: 'upscale', label: 'AI Image Upscaler', desc: 'เพิ่มความละเอียดรูป 2x / 4x ด้วย AI', enabled: true, img: 'assets/upscales-img.webp', cats: ['image'] },
    { id: 'ocr', label: 'อ่านข้อความจากภาพ', desc: 'ดึงข้อความจากรูปภาพ (OCR)', enabled: true, img: 'assets/ocr.webp', cats: ['image', 'text'] },
    { id: 'color-picker', label: 'ดึงสีจากรูป', desc: 'ดูดสีและชุดสีหลักจากรูป ได้ค่า HEX, RGB, HSL', enabled: true, img: 'assets/pick-color.webp', cats: ['image'] },
    { id: 'brick-breaker', label: 'Brick Breaker', desc: 'เกมทุบอิฐ เก็บไอเทมเพิ่มลูกบอลให้เต็มจอ', enabled: true, img: 'assets/brick-breaker.webp', cats: ['game'] },
    { id: 'spot-difference', label: 'จับผิดภาพ', desc: 'หาจุดต่างระหว่างสองภาพ ยิ่งด่านสูงยิ่งยาก', enabled: true, img: 'assets/spot-difference.webp', cats: ['game'] }
  ];
  // Home-page category filter; a tool can sit in more than one category.
  var TOOL_CATEGORIES = [
    { id: 'all', label: 'ทั้งหมด', icon: 'bi-grid' },
    { id: 'pdf', label: 'PDF', icon: 'bi-file-earmark-pdf' },
    { id: 'convert', label: 'แปลงไฟล์', icon: 'bi-arrow-repeat' },
    { id: 'image', label: 'รูปภาพ', icon: 'bi-image' },
    { id: 'text', label: 'ข้อความ', icon: 'bi-fonts' },
    { id: 'file', label: 'จัดการไฟล์', icon: 'bi-folder2' },
    { id: 'security', label: 'ความปลอดภัย', icon: 'bi-shield-lock' },
    { id: 'game', label: 'เกม', icon: 'bi-controller' }
  ];
  var CATEGORY_STORAGE_KEY = 'toolbox.category';
  var activeCategory = 'all';
  try {
    var savedCategory = localStorage.getItem(CATEGORY_STORAGE_KEY);
    if (TOOL_CATEGORIES.some(function (c) { return c.id === savedCategory; })) activeCategory = savedCategory;
  } catch (e) { /* storage unavailable (private mode) */ }

  var $categoryGrid = $('#category-grid');
  var $toolSearch = $('#tool-search');

  // Favorites, history and theme live in localStorage: per-browser
  // conveniences only, so every read tolerates missing or corrupt data.
  var FAVORITES_KEY = 'toolbox.favorites';
  var HISTORY_KEY = 'toolbox.history';
  var HISTORY_ENABLED_KEY = 'toolbox.historyEnabled';
  var THEME_KEY = 'toolbox.theme';
  var HISTORY_MAX = 12;
  function storeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function storeSet(key, value) {
    try {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    } catch (e) { /* storage unavailable (private mode) */ }
  }
  function isToolId(id) { return TOOLS.some(function (t) { return t.id === id; }); }
  function loadFavorites() {
    try {
      var list = JSON.parse(storeGet(FAVORITES_KEY) || '[]');
      return Array.isArray(list) ? list.filter(function (id, i) { return typeof id === 'string' && isToolId(id) && list.indexOf(id) === i; }) : [];
    } catch (e) { return []; }
  }
  function loadHistory() {
    try {
      var list = JSON.parse(storeGet(HISTORY_KEY) || '[]');
      if (!Array.isArray(list)) return [];
      return list.filter(function (h) { return h && typeof h.id === 'string' && isToolId(h.id) && typeof h.t === 'number' && isFinite(h.t); })
        .slice(0, HISTORY_MAX);
    } catch (e) { return []; }
  }
  var favorites = loadFavorites();
  var historyList = loadHistory();
  function historyEnabled() { return storeGet(HISTORY_ENABLED_KEY) !== '0'; }
  function renderFavoriteCount() {
    var $count = $('#fav-count');
    $count.text(favorites.length);
    if (favorites.length) $count.removeAttr('hidden'); else $count.attr('hidden', true);
    // Pink filled heart once something is favorited, same as the tile badge.
    $('#fav-nav-icon').attr('src', favorites.length ? 'assets/icons/icon-favorite-filled.svg' : 'assets/icons/icon-favorite.svg');
  }
  function saveFavorites() {
    storeSet(FAVORITES_KEY, favorites.length ? JSON.stringify(favorites) : null);
    renderFavoriteCount();
  }
  renderFavoriteCount();
  function saveHistory() { storeSet(HISTORY_KEY, historyList.length ? JSON.stringify(historyList) : null); }
  function toggleFavorite(id) {
    var i = favorites.indexOf(id);
    if (i === -1) favorites.push(id); else favorites.splice(i, 1);
    saveFavorites();
  }
  function recordToolUse(id) {
    if (!historyEnabled()) return;
    historyList = historyList.filter(function (h) { return h.id !== id; });
    historyList.unshift({ id: id, t: Date.now() });
    historyList = historyList.slice(0, HISTORY_MAX);
    saveHistory();
  }
  function timeAgo(t) {
    var sec = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (sec < 60) return 'เมื่อสักครู่';
    if (sec < 3600) return Math.floor(sec / 60) + ' นาทีที่แล้ว';
    if (sec < 86400) return Math.floor(sec / 3600) + ' ชั่วโมงที่แล้ว';
    if (sec < 86400 * 7) return Math.floor(sec / 86400) + ' วันที่แล้ว';
    return new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Theme: 'light' | 'dark' | 'system' (follows the OS setting live).
  var themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function currentThemePref() {
    var v = storeGet(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  }
  function applyTheme() {
    var pref = currentThemePref();
    var dark = pref === 'dark' || (pref === 'system' && themeMedia && themeMedia.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  applyTheme();
  if (themeMedia) {
    var onSchemeChange = function () { if (currentThemePref() === 'system') applyTheme(); };
    if (themeMedia.addEventListener) themeMedia.addEventListener('change', onSchemeChange);
    else if (themeMedia.addListener) themeMedia.addListener(onSchemeChange);
  }

  var VIEW_READY = {
    merge: mergeViewReady, split: splitViewReady, 'convert-files': convertFilesViewReady,
    'video-convert': videoConvertViewReady, 'video-compress': videoCompressViewReady,
    'text-gen': textGenViewReady, 'test-file': testFileViewReady, 'file-resize': fileResizeViewReady,
    'file-encrypt': fileEncryptViewReady, 'file-decrypt': fileDecryptViewReady, ocr: ocrViewReady,
    'text-compare': textCompareViewReady, 'db-compare': dbCompareViewReady, 'convert-case': convertCaseViewReady,
    'html-preview': htmlPreviewViewReady, 'code-format': codeFormatViewReady, 'json-format': jsonFormatViewReady,
    compress: imageCompressViewReady, upscale: upscaleViewReady, 'color-picker': colorPickerViewReady,
    'brick-breaker': brickBreakerViewReady, 'spot-difference': spotDifferenceViewReady
  };
  // Warm up a tool's view and libs while the pointer is on its tile, so the click opens instantly.
  function prefetchTool(id) {
    if (VIEW_READY[id]) VIEW_READY[id].promise();
    loadHeavyLibs();
  }

  function makeToolTile(tool, note) {
    // A div wrapper so the favorite button isn't nested inside another button;
    // the inner button keeps keyboard access and its click bubbles to $el.
    var $el = $('<div>');
    // One shared lavender "glass" style (css/styles.css .tool-tile) so tiles follow the site tone.
    $el.addClass('relative flex items-center gap-3.5 rounded-2xl px-4 py-4 transition duration-150 text-left w-full')
      .addClass(tool.enabled ? 'tool-tile group' : 'tool-tile tool-tile-disabled');
    if (tool.enabled) {
      $el.addClass('cursor-pointer hover:-translate-y-0.5 active:translate-y-0');
    } else {
      $el.attr({ role: 'group', 'aria-disabled': 'true' });
      $el.addClass('cursor-default');
    }
    // Icon + text dim together for a disabled tool, but the "เร็วๆ นี้" tag
    // stays a sibling so it keeps its own saturated color.
    var $text = $('<span>').addClass('flex-1 min-w-0');
    if (!tool.enabled) $text.addClass('opacity-60');
    var $title = $('<span>').addClass('flex items-center gap-1.5 flex-wrap');
    $title.append($('<span>').addClass('text-[14.5px] font-extrabold text-ink leading-tight').text(tool.label));
    if (!tool.enabled) {
      $title.append(
        $('<span>').addClass('inline-flex items-center gap-1 rounded-full bg-badsoft px-2 py-0.5').append(
          $('<span>').addClass('h-1.5 w-1.5 flex-none rounded-full bg-bad').attr('aria-hidden', 'true'),
          $('<span>').addClass('text-[9.5px] font-bold text-bad leading-none whitespace-nowrap').text('เร็วๆ นี้')
        )
      );
    }
    $text.append($title, $('<span>').addClass('block text-[12px] text-inksoft mt-0.5 leading-snug line-clamp-2').text(tool.desc));
    if (note) $text.append($('<span>').addClass('flex items-center gap-1 text-[11px] font-semibold text-accentdeep mt-0.5').append($('<i>').addClass('bi bi-clock-history leading-none'), $('<span>').text(note)));
    var $iconBox = $('<span>').addClass('flex h-11 w-11 flex-none items-center justify-center rounded-xl overflow-hidden bg-cardicon ring-1 ring-line shadow-sm')
      .append($('<img>').attr({ src: tool.img, alt: '', width: 44, height: 44, decoding: 'async', loading: 'lazy' }).addClass('h-full w-full object-cover'));
    var $arrow = $('<img>').attr({ src: 'assets/icons/icon-right-click.webp', alt: '', 'aria-hidden': 'true', width: 32, height: 32, decoding: 'async' })
      .addClass('h-8 w-8 flex-none object-contain drop-shadow-sm transition-transform duration-150')
      .addClass(tool.enabled ? 'group-hover:translate-x-0.5' : 'grayscale opacity-50');
    if (tool.enabled) {
      var $main = $('<button>').attr('type', 'button')
        .addClass('flex flex-1 min-w-0 items-center gap-3.5 text-left bg-transparent border-none p-0 cursor-pointer rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-4')
        .append($iconBox, $text);
      var fav = favorites.indexOf(tool.id) !== -1;
      var favLabel = fav ? 'นำออกจากรายการโปรด' : 'เพิ่มในรายการโปรด';
      // Badge on the icon's corner so it takes no width from the text.
      var $fav = $('<button>').attr({ type: 'button', 'aria-pressed': fav ? 'true' : 'false', 'aria-label': favLabel, title: favLabel })
        .addClass('fav-btn absolute left-[50px] top-[7px] flex h-6 w-6 items-center justify-center rounded-full bg-surface ring-1 ring-line shadow-sm cursor-pointer transition duration-150 hover:scale-110 focus-visible:opacity-100')
        .addClass(fav ? 'is-fav' : 'opacity-0 group-hover:opacity-100')
        .append($('<img>').attr({ src: fav ? 'assets/icons/icon-favorite-filled.svg' : 'assets/icons/icon-favorite.svg', alt: '' }).addClass('h-3.5 w-3.5'))
        .on('click', function (e) {
          e.stopPropagation();
          toggleFavorite(tool.id);
          renderCategories();
          // Keep keyboard focus on the same tile's heart after the re-render.
          $categoryGrid.find('[data-tool="' + tool.id + '"] .fav-btn').trigger('focus');
        });
      $el.attr('data-tool', tool.id).append($main, $fav, $arrow);
      $el.on('click', function () { recordToolUse(tool.id); });
      $el.one('pointerenter focusin touchstart', function () { prefetchTool(tool.id); });
    } else {
      $el.append($iconBox, $text, $arrow);
    }
    if (tool.id === 'convert') {
      $el.on('click', function () { openView($viewPdf); });
    } else if (tool.id === 'merge') {
      $el.on('click', function () {
        $.when(mergeViewReady).done(function () { openView($viewMerge); });
      });
    } else if (tool.id === 'split') {
      $el.on('click', function () {
        $.when(splitViewReady).done(function () { openView($viewSplit); });
      });
    } else if (tool.id === 'convert-files') {
      $el.on('click', function () {
        $.when(convertFilesViewReady).done(function () {
          if (convertFilesViewApi) convertFilesViewApi.reset();
          openView($viewConvertFiles);
        });
      });
    } else if (tool.id === 'video-convert') {
      $el.on('click', function () {
        $.when(videoConvertViewReady).done(function () { openView($viewVideoConvert); });
      });
    } else if (tool.id === 'video-compress') {
      $el.on('click', function () {
        $.when(videoCompressViewReady).done(function () { openView($viewVideoCompress); });
      });
    } else if (tool.id === 'text-gen') {
      $el.on('click', function () {
        $.when(textGenViewReady).done(function () { openView($viewTextGen); });
      });
    } else if (tool.id === 'test-file') {
      $el.on('click', function () {
        $.when(testFileViewReady).done(function () { openView($viewTestFile); });
      });
    } else if (tool.id === 'file-resize') {
      $el.on('click', function () {
        $.when(fileResizeViewReady).done(function () { openView($viewFileResize); });
      });
    } else if (tool.id === 'file-encrypt') {
      $el.on('click', function () {
        $.when(fileEncryptViewReady).done(function () { openView($viewFileEncrypt); });
      });
    } else if (tool.id === 'file-decrypt') {
      $el.on('click', function () {
        $.when(fileDecryptViewReady).done(function () { openView($viewFileDecrypt); });
      });
    } else if (tool.id === 'ocr') {
      $el.on('click', function () {
        $.when(ocrViewReady).done(function () { openView($viewOcr); });
      });
    } else if (tool.id === 'text-compare') {
      $el.on('click', function () {
        $.when(textCompareViewReady).done(function () { openView($viewTextCompare); });
      });
    } else if (tool.id === 'db-compare') {
      $el.on('click', function () {
        $.when(dbCompareViewReady).done(function () { openView($viewDbCompare); });
      });
    } else if (tool.id === 'convert-case') {
      $el.on('click', function () {
        $.when(convertCaseViewReady).done(function () { openView($viewConvertCase); });
      });
    } else if (tool.id === 'html-preview') {
      $el.on('click', function () {
        $.when(htmlPreviewViewReady).done(function () { openView($viewHtmlPreview); });
      });
    } else if (tool.id === 'code-format') {
      $el.on('click', function () {
        $.when(codeFormatViewReady).done(function () { openView($viewCodeFormat); });
      });
    } else if (tool.id === 'json-format') {
      $el.on('click', function () {
        $.when(jsonFormatViewReady).done(function () { openView($viewJsonFormat); });
      });
    } else if (tool.id === 'compress') {
      $el.on('click', function () {
        $.when(imageCompressViewReady).done(function () { openView($viewImageCompress); });
      });
    } else if (tool.id === 'upscale') {
      $el.on('click', function () {
        $.when(upscaleViewReady).done(function () { openView($viewUpscale); });
      });
    } else if (tool.id === 'color-picker') {
      $el.on('click', function () {
        $.when(colorPickerViewReady).done(function () { openView($viewColorPicker); });
      });
    } else if (tool.id === 'brick-breaker') {
      $el.on('click', function () {
        $.when(brickBreakerViewReady).done(function () { openView($viewBrickBreaker); });
      });
    } else if (tool.id === 'spot-difference') {
      $el.on('click', function () {
        $.when(spotDifferenceViewReady).done(function () { openView($viewSpotDifference); });
      });
    }
    return $el;
  }

  var $categoryFilter = $('#category-filter');

  function inCategory(tool, catId) {
    return catId === 'all' || tool.cats.indexOf(catId) !== -1;
  }
  function renderCategoryFilter() {
    $categoryFilter.empty();
    TOOL_CATEGORIES.forEach(function (cat) {
      var active = cat.id === activeCategory;
      var count = TOOLS.filter(function (t) { return inCategory(t, cat.id) && !isHidden(t.id); }).length;
      var $chip = $('<button>').attr({ type: 'button', role: 'tab', 'aria-selected': active ? 'true' : 'false' })
        .addClass('inline-flex flex-none items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-bold whitespace-nowrap border transition-colors duration-150 cursor-pointer')
        .addClass(active ? 'bg-accent border-accent text-accentink' : 'bg-surface border-line text-inksoft hover:text-accentdeep hover:border-accent')
        .append(
          $('<i>').addClass('bi ' + cat.icon + ' text-[13px] leading-none'),
          $('<span>').text(cat.label),
          $('<span>').addClass('rounded-full px-1.5 text-[11px] leading-[18px] ' + (active ? 'bg-white/25' : 'bg-surface2')).text(count)
        );
      $chip.on('click', function () {
        activeCategory = cat.id;
        try { localStorage.setItem(CATEGORY_STORAGE_KEY, cat.id); } catch (e) { /* ignore */ }
        renderCategoryFilter();
        renderCategories();
      });
      $categoryFilter.append($chip);
    });
  }

  // Home grid modes: 'home' (categories), 'favorites', 'history'.
  var homeMode = 'home';
  function toolById(id) { return TOOLS.filter(function (t) { return t.id === id; })[0]; }

  // User-arranged home tile order (per browser). Tools added later that are
  // not in the saved list go last, in their default order.
  var ORDER_KEY = 'toolbox.order';
  function loadOrder() {
    try {
      var list = JSON.parse(storeGet(ORDER_KEY) || '[]');
      return Array.isArray(list) ? list.filter(function (id, i) { return typeof id === 'string' && isToolId(id) && list.indexOf(id) === i; }) : [];
    } catch (e) { return []; }
  }
  var toolOrder = loadOrder();
  function orderedTools() {
    if (!toolOrder.length) return TOOLS;
    function rank(t) {
      var i = toolOrder.indexOf(t.id);
      return i === -1 ? toolOrder.length + TOOLS.indexOf(t) : i;
    }
    return TOOLS.slice().sort(function (a, b) { return rank(a) - rank(b); });
  }
  var arranging = false;

  // Tools the user ticked to hide from the home grid (per browser).
  var HIDDEN_KEY = 'toolbox.hidden';
  function loadHidden() {
    try {
      var list = JSON.parse(storeGet(HIDDEN_KEY) || '[]');
      return Array.isArray(list) ? list.filter(function (id, i) { return typeof id === 'string' && isToolId(id) && list.indexOf(id) === i; }) : [];
    } catch (e) { return []; }
  }
  var hiddenTools = loadHidden();
  function isHidden(id) { return hiddenTools.indexOf(id) !== -1; }
  function toggleHidden(id) {
    var i = hiddenTools.indexOf(id);
    if (i === -1) hiddenTools.push(id); else hiddenTools.splice(i, 1);
    storeSet(HIDDEN_KEY, hiddenTools.length ? JSON.stringify(hiddenTools) : null);
  }
  var hiding = false;
  function renderHideCheck($tile, hidden) {
    $tile.attr('aria-checked', hidden ? 'true' : 'false');
    $tile.children().not('.hide-check').toggleClass('opacity-40', hidden);
    $tile.find('.hide-check')
      .toggleClass('bg-accent border-accent text-accentink', hidden)
      .toggleClass('bg-surface border-line text-transparent', !hidden);
  }

  function renderCategories() {
    var query = $toolSearch.val().trim().toLowerCase();
    var matches = function (t) { return !query || (t.label + ' ' + t.desc).toLowerCase().indexOf(query) !== -1; };
    $categoryGrid.empty();
    var items;
    var empty;
    if (arranging) {
      // Every tool is shown while arranging so the saved order is complete.
      orderedTools().forEach(function (t) {
        var $tile = makeToolTile(t).attr({ 'data-order-id': t.id, tabindex: 0, 'aria-label': t.label + ' — ลากหรือกดปุ่มลูกศรเพื่อย้าย' });
        $tile.find('button').attr('tabindex', -1);
        // Random speed, phase and swing per tile so they never jiggle in unison.
        // Kept small and slow on purpose: a large, fast wobble on many tiles is dizzying.
        var dur = 0.32 + Math.random() * 0.1;
        $tile[0].style.setProperty('--jiggle-dur', dur.toFixed(3) + 's');
        $tile[0].style.setProperty('--jiggle-delay', (-Math.random() * dur).toFixed(3) + 's');
        $tile[0].style.setProperty('--jiggle-angle', (0.25 + Math.random() * 0.15).toFixed(2) + 'deg');
        $categoryGrid.append($tile);
      });
      return;
    }
    if (hiding) {
      // Every tool is listed with a tick box; ticked tools are hidden from the home grid.
      orderedTools().forEach(function (t) {
        var $tile = makeToolTile(t).attr({ 'data-hide-id': t.id, role: 'checkbox', tabindex: 0, 'aria-label': 'ซ่อน ' + t.label });
        $tile.find('button').attr('tabindex', -1);
        $tile.append($('<span>').addClass('hide-check absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-md border-2 transition-colors duration-150')
          .attr('aria-hidden', 'true').append($('<i>').addClass('bi bi-check-lg text-[13px] leading-none')));
        renderHideCheck($tile, isHidden(t.id));
        $categoryGrid.append($tile);
      });
      return;
    }
    if (homeMode === 'favorites') {
      items = favorites.map(toolById).filter(function (t) { return t && matches(t); }).map(function (t) { return { tool: t }; });
      empty = query ? 'ไม่พบเครื่องมือที่ค้นหาในรายการโปรด' : 'ยังไม่มีรายการโปรด กดรูปหัวใจที่มุมไอคอนเครื่องมือเพื่อเพิ่ม';
    } else if (homeMode === 'history') {
      items = historyList.map(function (h) { return { tool: toolById(h.id), note: 'ใช้ล่าสุด ' + timeAgo(h.t) }; })
        .filter(function (it) { return it.tool && matches(it.tool); });
      empty = query ? 'ไม่พบเครื่องมือที่ค้นหาในประวัติ' : (historyEnabled() ? 'ยังไม่มีประวัติการใช้งาน' : 'ปิดการบันทึกประวัติอยู่ เปิดได้ที่ ตั้งค่า');
    } else {
      items = orderedTools().filter(function (t) { return inCategory(t, activeCategory) && !isHidden(t.id) && matches(t); }).map(function (t) { return { tool: t }; });
      empty = query ? (activeCategory === 'all' ? 'ไม่พบเครื่องมือที่ค้นหา' : 'ไม่พบเครื่องมือที่ค้นหาในหมวดนี้') : 'ยังไม่มีเครื่องมือในหมวดนี้';
    }
    if (!items.length) {
      $categoryGrid.append($('<p>').addClass('col-span-full text-sm text-inksoft text-center py-6').text(empty));
      return;
    }
    items.forEach(function (it) { $categoryGrid.append(makeToolTile(it.tool, it.note)); });
  }

  // Searching looks through every tool, so drop any category/favorites/history filter.
  $toolSearch.on('input', function () {
    if ($toolSearch.val().trim() && (homeMode !== 'home' || activeCategory !== 'all')) {
      activeCategory = 'all';
      try { localStorage.setItem(CATEGORY_STORAGE_KEY, 'all'); } catch (e) { /* ignore */ }
      renderCategoryFilter();
      setHomeMode('home');
      return;
    }
    renderCategories();
  });
  renderCategoryFilter();
  renderCategories();

  var HOME_SECTION_TEXT = {
    home: ['Category', 'เลือกหมวดหมู่ที่ต้องการใช้งาน'],
    favorites: ['Favorites', 'เครื่องมือที่คุณกดหัวใจไว้'],
    history: ['History', 'เครื่องมือที่ใช้ล่าสุด']
  };
  var $homeNavBtns = $('#home-nav [data-nav]');
  function setHomeMode(mode) {
    homeMode = mode;
    if (mode !== 'home') arranging = hiding = false;
    var editing = arranging || hiding;
    $homeNavBtns.each(function () {
      var on = $(this).data('nav') === mode;
      $(this).attr('aria-current', on ? 'page' : null)
        .toggleClass('bg-accentsoft text-accentdeep', on)
        .toggleClass('text-inksoft hover:text-ink hover:bg-surface2', !on);
    });
    $('#home-section-title').text(HOME_SECTION_TEXT[mode][0]);
    $('#home-section-sub').text(arranging ? 'ลากเมนูไปวางตำแหน่งที่ต้องการ แล้วกด "เสร็จ"'
      : hiding ? 'ติ๊กเลือกเมนูที่ต้องการซ่อน แล้วกด "เสร็จ"' : HOME_SECTION_TEXT[mode][1]);
    $categoryFilter.toggle(mode === 'home' && !editing);
    $('#home-filter-row').toggle(mode === 'home');
    $('#home-quote').toggleClass('md:block', mode === 'home' && !editing);
    $('#btn-history-clear').css('display', mode === 'history' && historyList.length ? 'inline-flex' : 'none');
    $toolSearch.prop('disabled', editing);
    $categoryGrid.toggleClass('is-arranging', arranging).toggleClass('is-hiding', hiding);
    $('#btn-hide').css('display', mode === 'home' && !arranging ? 'inline-flex' : 'none')
      .attr('aria-pressed', hiding ? 'true' : 'false')
      .toggleClass('bg-accent border-accent text-accentink hover:bg-accentdeep', hiding)
      .toggleClass('bg-surface border-line text-inksoft hover:border-accent hover:text-accentdeep', !hiding)
      .find('span').text(hiding ? 'เสร็จ' : 'ซ่อน' + (hiddenTools.length ? ' (' + hiddenTools.length + ')' : ''));
    $('#btn-hide i').toggleClass('bi-eye-slash', !hiding).toggleClass('bi-check-lg', hiding);
    $('#btn-arrange').css('display', mode === 'home' && !hiding ? 'inline-flex' : 'none')
      .attr('aria-pressed', arranging ? 'true' : 'false')
      .toggleClass('bg-accent border-accent text-accentink hover:bg-accentdeep', arranging)
      .toggleClass('bg-surface border-line text-inksoft hover:border-accent hover:text-accentdeep', !arranging)
      .find('span').text(arranging ? 'เสร็จ' : 'จัดเรียง');
    $('#btn-arrange i').toggleClass('bi-arrows-move', !arranging).toggleClass('bi-check-lg', arranging);
    $('#btn-arrange-reset').css('display', arranging ? 'inline-flex' : 'none').prop('disabled', !toolOrder.length);
    $('#btn-hide-all').css('display', hiding ? 'inline-flex' : 'none');
    updateHideAllBtn();
    renderCategories();
  }

  // ----- Arrange mode: iOS-style jiggle, drag (mouse/touch) or arrow keys -----
  function setArranging(on) {
    if (on) $toolSearch.val('');
    arranging = on;
    setHomeMode('home');
  }
  function saveOrderFromDom() {
    toolOrder = $categoryGrid.children('[data-order-id]').map(function () { return $(this).attr('data-order-id'); }).get();
    storeSet(ORDER_KEY, JSON.stringify(toolOrder));
    $('#btn-arrange-reset').prop('disabled', false);
  }
  $('#btn-arrange').on('click', function () { setArranging(!arranging); });
  $('#btn-arrange-reset').on('click', function () {
    if (!window.confirm('คืนลำดับเมนูเป็นค่าเริ่มต้น?')) return;
    toolOrder = [];
    storeSet(ORDER_KEY, null);
    setHomeMode('home');
  });
  $(document).on('keydown', function (e) {
    if (e.key !== 'Escape' || $settings.attr('hidden') === undefined) return;
    if (arranging) setArranging(false);
    else if (hiding) setHiding(false);
  });

  // ----- Hide mode: tick tools to hide them from the home grid -----
  function setHiding(on) {
    if (on) $toolSearch.val('');
    hiding = on;
    if (!on) renderCategoryFilter();
    setHomeMode('home');
  }
  function toggleHideTile(tile) {
    var id = tile.getAttribute('data-hide-id');
    toggleHidden(id);
    renderHideCheck($(tile), isHidden(id));
    updateHideAllBtn();
  }
  function allHidden() { return TOOLS.every(function (t) { return isHidden(t.id); }); }
  function updateHideAllBtn() {
    var all = allHidden();
    $('#btn-hide-all').attr('aria-pressed', all ? 'true' : 'false')
      .find('span').text(all ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด');
    $('#btn-hide-all i').toggleClass('bi-check2-square', !all).toggleClass('bi-square', all);
  }
  $('#btn-hide').on('click', function () { setHiding(!hiding); });
  $('#btn-hide-all').on('click', function () {
    hiddenTools = allHidden() ? [] : TOOLS.map(function (t) { return t.id; });
    storeSet(HIDDEN_KEY, hiddenTools.length ? JSON.stringify(hiddenTools) : null);
    $categoryGrid.children('[data-hide-id]').each(function () {
      renderHideCheck($(this), isHidden(this.getAttribute('data-hide-id')));
    });
    updateHideAllBtn();
  });

  var gridEl = $categoryGrid[0];
  var drag = null;
  // Tiles open their tool on click; arrange and hide modes swallow those clicks.
  gridEl.addEventListener('click', function (e) {
    if (!arranging && !hiding) return;
    e.preventDefault();
    e.stopPropagation();
    var tile = hiding && e.target.closest('[data-hide-id]');
    if (tile) toggleHideTile(tile);
  }, true);
  gridEl.addEventListener('keydown', function (e) {
    if (!hiding || (e.key !== ' ' && e.key !== 'Enter')) return;
    var tile = e.target.closest('[data-hide-id]');
    if (!tile) return;
    e.preventDefault();
    toggleHideTile(tile);
  });

  // Layout position of a tile, ignoring an in-flight FLIP transform.
  function layoutRect(el) {
    var r = el.getBoundingClientRect();
    var tf = getComputedStyle(el).transform;
    if (!tf || tf === 'none') return r;
    var m = new DOMMatrixReadOnly(tf);
    return { left: r.left - m.m41, top: r.top - m.m42, right: r.right - m.m41, bottom: r.bottom - m.m42 };
  }
  // Moves a tile in the DOM and slides the other tiles from where they were.
  function moveTileTo(tile, index) {
    var tiles = $categoryGrid.children('[data-order-id]').get();
    var from = tiles.indexOf(tile);
    if (index < 0 || index >= tiles.length || index === from) return false;
    var before = tiles.map(function (t) { return t.getBoundingClientRect(); });
    gridEl.insertBefore(tile, from < index ? tiles[index].nextSibling : tiles[index]);
    tiles.forEach(function (t, i) {
      if (t === tile && drag) return;
      t.style.transition = 'none';
      t.style.transform = '';
      var now = t.getBoundingClientRect();
      var dx = before[i].left - now.left, dy = before[i].top - now.top;
      if (!dx && !dy) return;
      t.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      void t.offsetWidth; // commit the start position before transitioning
      t.style.transition = 'transform 200ms ease';
      t.style.transform = '';
    });
    return true;
  }
  function positionDragged() {
    var t = drag.tile;
    t.style.transform = 'none';
    var r = t.getBoundingClientRect();
    t.style.transform = 'translate(' + (drag.x - drag.offX - r.left) + 'px,' + (drag.y - drag.offY - r.top) + 'px)';
  }
  function tileAt(x, y) {
    var hit = null;
    $categoryGrid.children('[data-order-id]').each(function () {
      if (this === drag.tile) return;
      var r = layoutRect(this);
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) { hit = this; return false; }
    });
    return hit;
  }

  var scrollRaf = 0;
  var scrollSpeed = 0;
  function autoScroll(y) {
    var edge = 70, h = window.innerHeight;
    scrollSpeed = y < edge ? -Math.ceil((edge - y) / 5) : (y > h - edge ? Math.ceil((y - (h - edge)) / 5) : 0);
    if (scrollSpeed && !scrollRaf) scrollRaf = requestAnimationFrame(stepScroll);
  }
  function stepScroll() {
    scrollRaf = 0;
    if (!drag || !scrollSpeed) return;
    window.scrollBy(0, scrollSpeed);
    positionDragged();
    scrollRaf = requestAnimationFrame(stepScroll);
  }

  gridEl.addEventListener('pointerdown', function (e) {
    if (!arranging || drag || e.button > 0) return;
    var tile = e.target.closest('[data-order-id]');
    if (!tile) return;
    e.preventDefault();
    tile.focus({ preventScroll: true });
    var r = tile.getBoundingClientRect();
    drag = { tile: tile, id: e.pointerId, offX: e.clientX - r.left, offY: e.clientY - r.top, x: e.clientX, y: e.clientY };
    tile.style.transition = 'none';
    tile.classList.add('is-dragging');
  });
  window.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    positionDragged();
    var target = tileAt(e.clientX, e.clientY);
    if (target) {
      moveTileTo(drag.tile, $categoryGrid.children('[data-order-id]').index(target));
      positionDragged();
    }
    autoScroll(e.clientY);
  });
  function endDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var t = drag.tile;
    drag = null;
    scrollSpeed = 0;
    var from = t.getBoundingClientRect();
    t.classList.remove('is-dragging');
    t.style.transform = 'none';
    var home = t.getBoundingClientRect();
    t.style.transform = 'translate(' + (from.left - home.left) + 'px,' + (from.top - home.top) + 'px)';
    void t.offsetWidth;
    t.style.transition = 'transform 200ms ease';
    t.style.transform = '';
    saveOrderFromDom();
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  gridEl.addEventListener('transitionend', function (e) {
    if (e.propertyName === 'transform' && e.target.hasAttribute('data-order-id')) e.target.style.transition = '';
  });
  gridEl.addEventListener('keydown', function (e) {
    if (!arranging || drag) return;
    var tile = e.target.closest('[data-order-id]');
    if (!tile) return;
    var step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    var index = $categoryGrid.children('[data-order-id]').index(tile);
    if (moveTileTo(tile, index + step)) {
      saveOrderFromDom();
      tile.focus({ preventScroll: true });
    }
  });
  function clearHistory() {
    historyList = [];
    saveHistory();
  }
  $('#btn-history-clear').on('click', function () {
    if (!window.confirm('ล้างประวัติการใช้งานทั้งหมด?')) return;
    clearHistory();
    setHomeMode('history');
  });

  // ----- Settings dialog -----
  var $settings = $('#settings-dialog');
  var $themeBtns = $('#settings-theme [data-theme-value]');
  var $historyToggle = $('#settings-history-enabled');
  var settingsReturnFocus = null;
  function renderSettings() {
    var pref = currentThemePref();
    $themeBtns.each(function () {
      var on = $(this).data('theme-value') === pref;
      $(this).attr('aria-checked', on ? 'true' : 'false')
        .toggleClass('bg-accent text-accentink shadow-sm', on)
        .toggleClass('text-inksoft hover:text-ink', !on);
    });
    $historyToggle.prop('checked', historyEnabled());
    $('#btn-settings-clear-fav').prop('disabled', !favorites.length)
      .find('span').text('ล้างรายการโปรด' + (favorites.length ? ' (' + favorites.length + ')' : ''));
    $('#btn-settings-clear-history').prop('disabled', !historyList.length)
      .find('span').text('ล้างประวัติ' + (historyList.length ? ' (' + historyList.length + ')' : ''));
    $('#btn-settings-reset-order').prop('disabled', !toolOrder.length);
  }
  function openSettings() {
    settingsReturnFocus = document.activeElement;
    renderSettings();
    $settings.removeAttr('hidden');
    $('#btn-settings-close').trigger('focus');
  }
  function closeSettings() {
    $settings.attr('hidden', true);
    setHomeMode(homeMode);
    // On mobile the settings entry sits in the collapsed menu; fall back to its toggle.
    if (settingsReturnFocus && $(settingsReturnFocus).is(':visible')) settingsReturnFocus.focus();
    else if ($navToggle.is(':visible')) $navToggle.trigger('focus');
  }
  // ----- Mobile menu (below md the nav is a dropdown) -----
  var $nav = $('#home-nav');
  var $navToggle = $('#btn-nav-toggle');
  function setNavOpen(open) {
    $nav.toggleClass('hidden', !open).toggleClass('flex', open);
    $navToggle.attr({ 'aria-expanded': open ? 'true' : 'false', 'aria-label': open ? 'ปิดเมนู' : 'เปิดเมนู' })
      .find('i').toggleClass('bi-list', !open).toggleClass('bi-x-lg', open);
  }
  $navToggle.on('click', function (e) {
    e.stopPropagation();
    setNavOpen($navToggle.attr('aria-expanded') !== 'true');
  });
  $(document).on('click', function (e) {
    if ($navToggle.attr('aria-expanded') === 'true' && !$(e.target).closest('#home-nav').length) setNavOpen(false);
  });
  $(document).on('keydown', function (e) {
    if (e.key === 'Escape' && $navToggle.attr('aria-expanded') === 'true') { setNavOpen(false); $navToggle.trigger('focus'); }
  });
  if (window.matchMedia) {
    var mdQuery = window.matchMedia('(min-width: 768px)');
    var onMd = function () { if (mdQuery.matches) setNavOpen(false); };
    if (mdQuery.addEventListener) mdQuery.addEventListener('change', onMd); else if (mdQuery.addListener) mdQuery.addListener(onMd);
  }

  $homeNavBtns.on('click', function () {
    var nav = $(this).data('nav');
    setNavOpen(false);
    if (nav === 'settings') openSettings(); else setHomeMode(nav);
  });
  $('#btn-settings-close').on('click', closeSettings);
  $settings.on('click', function (e) { if (e.target === this) closeSettings(); });
  $settings.on('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); closeSettings(); return; }
    if (e.key !== 'Tab') return;
    // Keep Tab focus inside the dialog.
    var $f = $settings.find('button:not(:disabled), input:not(:disabled)').filter(':visible');
    if (!$f.length) return;
    if (e.shiftKey && document.activeElement === $f[0]) { e.preventDefault(); $f.last().trigger('focus'); }
    else if (!e.shiftKey && document.activeElement === $f.last()[0]) { e.preventDefault(); $f.first().trigger('focus'); }
  });
  $themeBtns.on('click', function () {
    var v = $(this).data('theme-value');
    storeSet(THEME_KEY, v === 'system' ? null : v);
    applyTheme();
    renderSettings();
  });
  $historyToggle.on('change', function () {
    var on = $historyToggle.prop('checked');
    storeSet(HISTORY_ENABLED_KEY, on ? null : '0');
    // Turning history off also forgets what was recorded.
    if (!on) clearHistory();
    renderSettings();
  });
  $('#btn-settings-clear-fav').on('click', function () {
    if (!window.confirm('ล้างรายการโปรดทั้งหมด?')) return;
    favorites = [];
    saveFavorites();
    renderSettings();
  });
  $('#btn-settings-clear-history').on('click', function () {
    if (!window.confirm('ล้างประวัติการใช้งานทั้งหมด?')) return;
    clearHistory();
    renderSettings();
  });
  $('#btn-settings-reset-order').on('click', function () {
    if (!window.confirm('คืนลำดับเมนูเป็นค่าเริ่มต้น?')) return;
    toolOrder = [];
    storeSet(ORDER_KEY, null);
    renderSettings();
  });
  setHomeMode('home');

  // ---------- Helpers ----------
  function range(a, b) { var r = []; for (var i = a; i <= b; i++) r.push(i); return r; }
  function pad(n, max) { var len = String(max).length; var s = String(n); while (s.length < len) s = '0' + s; return s; }
  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function parsePageList(spec, maxPage) {
    if (!spec || !spec.trim()) return null;
    var parts = spec.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var pages = {};
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].match(/^(\d+)(?:-(\d+))?$/);
      if (!m) throw new Error('รูปแบบไม่ถูกต้อง: "' + parts[i] + '"');
      var start = parseInt(m[1], 10);
      var end = m[2] ? parseInt(m[2], 10) : start;
      if (start < 1 || end < 1 || start > maxPage || end > maxPage || start > end) {
        throw new Error('หมายเลขหน้าไม่ถูกต้อง: "' + parts[i] + '" (เอกสารมี ' + maxPage + ' หน้า)');
      }
      for (var p = start; p <= end; p++) { if (!pages[p]) { pages[p] = true; out.push(p); } }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function parsePageGroups(spec, maxPage) {
    var parts = spec.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) throw new Error('กรุณาระบุช่วงหน้าที่ต้องการแยก');
    var groups = [];
    for (var i = 0; i < parts.length; i++) {
      var m = parts[i].match(/^(\d+)(?:-(\d+))?$/);
      if (!m) throw new Error('รูปแบบไม่ถูกต้อง: "' + parts[i] + '"');
      var start = parseInt(m[1], 10);
      var end = m[2] ? parseInt(m[2], 10) : start;
      if (start < 1 || end < 1 || start > maxPage || end > maxPage || start > end) {
        throw new Error('หมายเลขหน้าไม่ถูกต้อง: "' + parts[i] + '" (เอกสารมี ' + maxPage + ' หน้า)');
      }
      var pages = [];
      for (var p = start; p <= end; p++) pages.push(p);
      groups.push(pages);
    }
    return groups;
  }

  async function renderPageToCanvas(pdfDoc, pageNum, scale) {
    var page = await pdfDoc.getPage(pageNum);
    var viewport = page.getViewport({ scale: scale });
    var canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    var ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport: viewport }).promise;
    return canvas;
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob); else reject(new Error('แปลงรูปภาพล้มเหลว'));
      }, mime, quality);
    });
  }

  async function deliverFiles(files, zipBaseName) {
    var finalName, finalBlob;
    if (files.length === 1) {
      finalName = files[0].name;
      finalBlob = files[0].blob;
    } else {
      var zip = new JSZip();
      for (var i = 0; i < files.length; i++) zip.file(files[i].name, files[i].blob);
      finalBlob = await zip.generateAsync({ type: 'blob' });
      finalName = zipBaseName + '.zip';
    }

    if (CLAUDE_MODE) {
      if (!claudeDownloads) throw new Error('การบันทึกไฟล์ไม่พร้อมใช้งานในมุมมองนี้');
      return claudeDownloads.save({ filename: finalName, data: finalBlob });
    }

    triggerBlobDownload(finalName, finalBlob);
    return { status: 'saved' };
  }

  function describeDownloadError(err) {
    if (err && err.code === 'declined') return 'ยกเลิกการบันทึกไฟล์';
    if (err && err.code === 'rate_limited') return 'กำลังมีการบันทึกไฟล์อื่นอยู่ ลองใหม่อีกครั้ง';
    if (err && err.code === 'too_large') return 'ไฟล์มีขนาดใหญ่เกินไปสำหรับปลายทางที่เลือก';
    if (err && err.message) return err.message;
    return 'เกิดข้อผิดพลาดระหว่างบันทึกไฟล์';
  }

  // ---------- Upload ----------
  var $dropzone = $('#dropzone');
  var $fileInput = $('#file-input');
  var $uploadError = $('#upload-error');
  var $docCard = $('#doc-card');
  var $docThumb = $('#doc-thumb');
  var $docName = $('#doc-name');
  var $docPages = $('#doc-pages');
  var $docSize = $('#doc-size');
  var $panelConvert = $('#panel-convert');
  var $passwordCard = $('#password-card');
  var $passwordFilename = $('#password-filename');
  var $passwordInput = $('#password-input');
  var $passwordError = $('#password-error');
  var $btnUnlock = $('#btn-unlock');
  var $docLockNote = $('#doc-lock-note');
  var pendingFile = null;

  function setPanelActive($panel, active) {
    $panel.toggleClass('opacity-45 pointer-events-none', !active);
    $panel.toggleClass('opacity-100 pointer-events-auto', active);
  }

  $dropzone.on('click', function () { $fileInput.trigger('click'); });
  $dropzone.on('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
  });
  $dropzone.on('dragenter dragover', function (e) {
    e.preventDefault();
    $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
  });
  $dropzone.on('dragleave drop', function (e) {
    e.preventDefault();
    $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
  });
  $dropzone.on('drop', function (e) {
    var dt = e.originalEvent.dataTransfer;
    var f = dt && dt.files && dt.files[0];
    if (f) handleFile(f);
  });
  $fileInput.on('change', function () {
    if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
    $fileInput.val('');
  });
  $('#doc-clear').on('click', function () {
    state.pdf = null;
    pendingFile = null;
    $docCard.css('display', 'none');
    hidePasswordPrompt();
    setPanelActive($panelConvert, false);
    setConvertStatus('', 'neutral');
  });

  function isPasswordException(err) {
    return !!err && (err.name === 'PasswordException' || /password/i.test(err.message || ''));
  }

  async function handleFile(file) {
    var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (!isPdf) { showUploadError('รองรับเฉพาะไฟล์ PDF เท่านั้น'); return; }
    if (!window.pdfjsLib) { showUploadError('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้'); return; }
    showUploadError('');
    hidePasswordPrompt();
    $docCard.css('display', 'none');
    $dropzone.css('opacity', '.6');
    try {
      var buf = await file.arrayBuffer();
      var doc;
      try {
        doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      } catch (err) {
        if (isPasswordException(err)) {
          pendingFile = file;
          showPasswordPrompt(file.name);
          return;
        }
        throw err;
      }
      await finalizeLoadedDoc(file, doc, null);
    } catch (err) {
      showUploadError('ไม่สามารถอ่านไฟล์ PDF นี้ได้ ไฟล์อาจเสียหาย');
      state.pdf = null;
    } finally {
      $dropzone.css('opacity', '1');
    }
  }

  function showPasswordPrompt(filename) {
    $passwordFilename.text(filename);
    $passwordError.text('');
    $passwordInput.val('');
    $passwordCard.css('display', 'flex');
    $passwordInput.trigger('focus');
  }
  function hidePasswordPrompt() {
    $passwordCard.css('display', 'none');
    $passwordError.text('');
    $passwordInput.val('');
  }
  function setUnlockBusy(busy) {
    $btnUnlock.prop('disabled', busy);
    $btnUnlock.toggleClass('busy', busy);
    $btnUnlock.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
    $passwordInput.prop('disabled', busy);
  }

  async function submitPassword() {
    if (!pendingFile) return;
    var pw = $passwordInput.val();
    if (!pw) { $passwordError.text('กรุณากรอกรหัสผ่าน'); return; }
    setUnlockBusy(true);
    $passwordError.text('');
    try {
      var buf = await pendingFile.arrayBuffer();
      var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), password: pw, isEvalSupported: false }).promise;
      var file = pendingFile;
      pendingFile = null;
      hidePasswordPrompt();
      await finalizeLoadedDoc(file, doc, pw);
    } catch (err) {
      if (isPasswordException(err)) {
        $passwordError.text('รหัสผ่านไม่ถูกต้อง ลองอีกครั้ง');
      } else {
        $passwordError.text('ไม่สามารถปลดล็อกไฟล์นี้ได้');
      }
    } finally {
      setUnlockBusy(false);
    }
  }
  $btnUnlock.on('click', submitPassword);
  $passwordInput.on('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); submitPassword(); }
  });

  async function finalizeLoadedDoc(file, doc, password) {
    var baseName = file.name.replace(/\.pdf$/i, '') || 'document';
    state.pdf = { file: file, doc: doc, pageCount: doc.numPages, baseName: baseName, size: file.size, password: password || null };
    await renderSummary();
    setPanelActive($panelConvert, true);
    setConvertStatus('', 'neutral');
    $('#convert-pages').val('');
  }

  async function renderSummary() {
    $docName.text(state.pdf.file.name);
    $docPages.text(state.pdf.pageCount + ' หน้า');
    $docSize.text(formatSize(state.pdf.size));
    $docLockNote.css('display', state.pdf.password ? 'flex' : 'none');
    $docThumb.empty();
    try {
      var canvas = await renderPageToCanvas(state.pdf.doc, 1, 0.3);
      $(canvas).addClass('w-full h-full object-cover block');
      $docThumb.append(canvas);
    } catch (e) { /* thumbnail is best-effort */ }
    $docCard.css('display', 'flex');
  }

  function showUploadError(msg) { $uploadError.text(msg || ''); }

  // ---------- Convert to images ----------
  var $btnConvert = $('#btn-convert');
  var $convertProgress = $('#convert-progress');
  var $convertStatusEl = $('#convert-status');

  function setConvertStatus(msg, kind) {
    $convertStatusEl.text(msg || '');
    $convertStatusEl.removeClass('text-good text-bad text-inksoft');
    if (kind === 'good') $convertStatusEl.addClass('text-good');
    else if (kind === 'bad') $convertStatusEl.addClass('text-bad');
    else $convertStatusEl.addClass('text-inksoft');
  }
  function setConvertBusy(busy) {
    $btnConvert.prop('disabled', busy);
    $btnConvert.toggleClass('busy', busy);
    $btnConvert.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
    $convertProgress.toggleClass('hidden', !busy);
    if (!busy) $convertProgress.find('.progress-fill').css('width', '0%');
  }
  function updateConvertProgress(done, total) {
    $convertProgress.find('.progress-fill').css('width', Math.round((done / total) * 100) + '%');
    setConvertStatus('กำลังแปลงหน้า ' + done + '/' + total + '…', 'neutral');
  }

  $btnConvert.on('click', async function () {
    if (!state.pdf) return;
    var format = $('#convert-format').val();
    var scaleMultiplier = Number($('#convert-scale').val());
    var pagesInput = $('#convert-pages').val();
    var pages;
    try {
      pages = parsePageList(pagesInput, state.pdf.pageCount) || range(1, state.pdf.pageCount);
    } catch (err) { setConvertStatus(err.message, 'bad'); return; }

    setConvertBusy(true);
    try {
      var mime = format === 'png' ? 'image/png' : 'image/jpeg';
      var ext = format === 'png' ? 'png' : 'jpg';
      var items = [];
      for (var i = 0; i < pages.length; i++) {
        updateConvertProgress(i, pages.length);
        var canvas = await renderPageToCanvas(state.pdf.doc, pages[i], scaleMultiplier * 1.5);
        var blob = await canvasToBlob(canvas, mime, mime === 'image/jpeg' ? 0.92 : undefined);
        items.push({
          name: state.pdf.baseName + '-page-' + pad(pages[i], state.pdf.pageCount) + '.' + ext,
          blob: blob,
          url: URL.createObjectURL(blob),
          page: pages[i],
          selected: true
        });
      }
      updateConvertProgress(pages.length, pages.length);
      setConvertStatus('', 'neutral');
      openGallery(items);
    } catch (err) {
      setConvertStatus(err && err.message ? err.message : 'เกิดข้อผิดพลาดระหว่างแปลงไฟล์', 'bad');
    } finally {
      setConvertBusy(false);
    }
  });

  // ---------- Gallery ----------
  var $galleryGrid = $('#gallery-grid');
  var $galleryCounter = $('#gallery-counter');
  var $btnGalleryToggleAll = $('#btn-gallery-toggle-all');
  var $btnGallerySave = $('#btn-gallery-save');
  var $gallerySaveLabel = $('#gallery-save-label');
  var $galleryStatusEl = $('#gallery-status');
  var gallery = { items: [] };

  function revokeGalleryUrls() {
    gallery.items.forEach(function (it) { URL.revokeObjectURL(it.url); });
  }

  function setGalleryStatus(msg, kind) {
    $galleryStatusEl.text(msg || '');
    $galleryStatusEl.removeClass('text-good text-bad text-inksoft');
    if (kind === 'good') $galleryStatusEl.addClass('text-good');
    else if (kind === 'bad') $galleryStatusEl.addClass('text-bad');
    else if (kind === 'neutral') $galleryStatusEl.addClass('text-inksoft');
  }

  function updateGalleryCounter() {
    var total = gallery.items.length;
    var selected = gallery.items.filter(function (it) { return it.selected; }).length;
    $galleryCounter.text('เลือก ' + selected + ' จาก ' + total + ' รูป');
    $btnGalleryToggleAll.text(selected === total ? 'ไม่เลือกเลย' : 'เลือกทั้งหมด');
    $btnGallerySave.prop('disabled', selected === 0);
    $gallerySaveLabel.text(selected > 0 ? ('ดาวน์โหลด (' + selected + ')') : 'ดาวน์โหลด');
  }

  function setItemSelected($item, item, selected) {
    item.selected = selected;
    $item.toggleClass('border-accent shadow-[0_0_0_2px_var(--accent)_inset]', selected);
    $item.toggleClass('border-line shadow-sm', !selected);
    $item.find('img').toggleClass('opacity-100', selected).toggleClass('opacity-35', !selected);
  }

  function openGallery(items) {
    gallery.items = items;
    $galleryGrid.empty();
    items.forEach(function (item) {
      var $label = $('<label>').addClass('relative block aspect-[3/4] rounded-xl overflow-hidden cursor-pointer border border-accent shadow-[0_0_0_2px_var(--accent)_inset] bg-surface');
      var $checkbox = $('<input>').attr('type', 'checkbox').addClass('absolute top-2 left-2 z-[2] w-[19px] h-[19px] accent-accent cursor-pointer').prop('checked', true);
      var $img = $('<img>').attr({ src: item.url, alt: 'หน้า ' + item.page }).addClass('w-full h-full object-contain block bg-surface2 transition-opacity duration-150 opacity-100');
      var $caption = $('<span>').addClass('absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent text-white text-[11px] font-bold text-center pt-2.5 pb-1 px-1').text('หน้า ' + item.page);
      $label.append($checkbox, $img, $caption);
      $checkbox.on('change', function () {
        setItemSelected($label, item, $checkbox.prop('checked'));
        updateGalleryCounter();
      });
      $galleryGrid.append($label);
    });
    setGalleryStatus('', '');
    updateGalleryCounter();
    $viewPdf.attr('hidden', true);
    $viewGallery.removeAttr('hidden');
  }

  function closeGallery() {
    revokeGalleryUrls();
    gallery.items = [];
    $galleryGrid.empty();
    $viewGallery.attr('hidden', true);
    $viewPdf.removeAttr('hidden');
  }

  $btnGalleryToggleAll.on('click', function () {
    var total = gallery.items.length;
    var selectedCount = gallery.items.filter(function (it) { return it.selected; }).length;
    var makeSelected = selectedCount !== total;
    gallery.items.forEach(function (it, idx) {
      var $item = $galleryGrid.children().eq(idx);
      $item.find('input').prop('checked', makeSelected);
      setItemSelected($item, it, makeSelected);
    });
    updateGalleryCounter();
  });

  $('#btn-gallery-back').on('click', closeGallery);

  // Always saves each selected page as its own image file — never bundled
  // into a zip — so what lands in Downloads (or Photos) is exactly the
  // pictures picked.
  async function saveGalleryImages(selected) {
    if (CLAUDE_MODE) {
      if (!claudeDownloads) {
        setGalleryStatus('การบันทึกไฟล์ไม่พร้อมใช้งานในมุมมองนี้', 'bad');
        return;
      }
      var savedCount = 0;
      for (var i = 0; i < selected.length; i++) {
        setGalleryStatus('กำลังบันทึกรูปที่ ' + (i + 1) + '/' + selected.length + '…', 'neutral');
        try {
          await claudeDownloads.save({ filename: selected[i].name, data: selected[i].blob });
          savedCount++;
        } catch (err) {
          if (err && err.code === 'declined') break;
          setGalleryStatus(describeDownloadError(err), 'bad');
          return;
        }
      }
      setGalleryStatus('บันทึกแล้ว ' + savedCount + ' จาก ' + selected.length + ' รูป', 'good');
      return;
    }

    /* On a device that supports the Web Share API with files (phones —
       Android Chrome, iOS Safari), sharing hands the images straight to the
       OS share sheet where "Save Image(s)"/"Save to Photos" drops them into
       the Camera Roll in one tap. Desktop browsers generally don't support
       sharing files, so they fall through to the plain <a download> loop,
       which saves straight into the browser's default Downloads folder with
       no extra dialog. There's no way to skip the share-sheet tap on mobile
       — browsers don't allow a page to write to Photos silently. */
    var shareFiles = selected.map(function (it) { return new File([it.blob], it.name, { type: it.blob.type }); });
    if (navigator.canShare && navigator.canShare({ files: shareFiles })) {
      try {
        await navigator.share({ files: shareFiles });
        setGalleryStatus('บันทึกแล้ว ' + selected.length + ' รูป', 'good');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          setGalleryStatus('ยกเลิกการบันทึก', 'neutral');
          return;
        }
        // Sharing failed for another reason — fall through to direct download.
      }
    }

    for (var j = 0; j < selected.length; j++) {
      triggerBlobDownload(selected[j].name, selected[j].blob);
      await new Promise(function (resolve) { setTimeout(resolve, 180); });
    }
    setGalleryStatus('ดาวน์โหลดแล้ว ' + selected.length + ' รูป', 'good');
  }

  $btnGallerySave.on('click', async function () {
    var selected = gallery.items.filter(function (it) { return it.selected; });
    if (!selected.length) return;
    $btnGallerySave.prop('disabled', true).addClass('busy');
    $btnGallerySave.find('.spinner').removeClass('hidden').addClass('inline-block');
    setGalleryStatus('', 'neutral');
    try {
      await saveGalleryImages(selected);
    } finally {
      $btnGallerySave.removeClass('busy');
      $btnGallerySave.find('.spinner').addClass('hidden').removeClass('inline-block');
      updateGalleryCounter();
    }
  });

  // ---------- Split ----------
  // Wires up the "split PDF" view once its markup (views/split.html) has been
  // fetched and mounted — see splitViewReady above. This view has its own
  // independent single-file upload/password flow (separate element ids and
  // state from the "convert to images" view's #dropzone/#file-input above),
  // since the two are now separate top-level tools instead of sharing one
  // uploaded document.
  function initSplitView() {
    var splitState = { pdf: null };
    var pendingSplitFile = null;

    var $dropzone = $('#split-dropzone');
    var $fileInput = $('#split-file-input');
    var $uploadError = $('#split-upload-error');
    var $docCard = $('#split-doc-card');
    var $docThumb = $('#split-doc-thumb');
    var $docName = $('#split-doc-name');
    var $docPages = $('#split-doc-pages');
    var $docSize = $('#split-doc-size');
    var $docLockNote = $('#split-doc-lock-note');
    var $panel = $('#split-panel');
    var $passwordCard = $('#split-password-card');
    var $passwordFilename = $('#split-password-filename');
    var $passwordInput = $('#split-password-input');
    var $passwordError = $('#split-password-error');
    var $btnUnlock = $('#btn-split-unlock');

    var $btnSplit = $('#btn-split');
    var $splitProgress = $('#split-progress');
    var $splitStatusEl = $('#split-status');
    var $splitRangesField = $('#split-ranges-field');

    $('input[name="split-mode"]').on('change', function () {
      $splitRangesField.css('display', $('input[name="split-mode"]:checked').val() === 'custom' ? 'block' : 'none');
    });

    function setSplitStatus(msg, kind) {
      $splitStatusEl.text(msg || '');
      $splitStatusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $splitStatusEl.addClass('text-good');
      else if (kind === 'bad') $splitStatusEl.addClass('text-bad');
      else $splitStatusEl.addClass('text-inksoft');
    }
    function setSplitBusy(busy) {
      $btnSplit.prop('disabled', busy);
      $btnSplit.toggleClass('busy', busy);
      $btnSplit.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $splitProgress.toggleClass('hidden', !busy);
      if (!busy) $splitProgress.find('.progress-fill').css('width', '0%');
    }
    function updateSplitProgress(done, total) {
      $splitProgress.find('.progress-fill').css('width', Math.round((done / total) * 100) + '%');
      setSplitStatus('กำลังแยกไฟล์ ' + done + '/' + total + '…', 'neutral');
    }

    function showUploadError(msg) { $uploadError.text(msg || ''); }

    function isPasswordExceptionLocal(err) {
      return !!err && (err.name === 'PasswordException' || /password/i.test(err.message || ''));
    }

    function showPasswordPrompt(filename) {
      $passwordFilename.text(filename);
      $passwordError.text('');
      $passwordInput.val('');
      $passwordCard.css('display', 'flex');
      $passwordInput.trigger('focus');
    }
    function hidePasswordPrompt() {
      $passwordCard.css('display', 'none');
      $passwordError.text('');
      $passwordInput.val('');
    }
    function setUnlockBusy(busy) {
      $btnUnlock.prop('disabled', busy);
      $btnUnlock.toggleClass('busy', busy);
      $btnUnlock.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $passwordInput.prop('disabled', busy);
    }

    async function handleFile(file) {
      var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (!isPdf) { showUploadError('รองรับเฉพาะไฟล์ PDF เท่านั้น'); return; }
      if (!window.pdfjsLib) { showUploadError('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้'); return; }
      showUploadError('');
      hidePasswordPrompt();
      $docCard.css('display', 'none');
      $dropzone.css('opacity', '.6');
      try {
        var buf = await file.arrayBuffer();
        var doc;
        try {
          doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
        } catch (err) {
          if (isPasswordExceptionLocal(err)) {
            pendingSplitFile = file;
            showPasswordPrompt(file.name);
            return;
          }
          throw err;
        }
        await finalizeLoadedDoc(file, doc, null);
      } catch (err) {
        showUploadError('ไม่สามารถอ่านไฟล์ PDF นี้ได้ ไฟล์อาจเสียหาย');
        splitState.pdf = null;
      } finally {
        $dropzone.css('opacity', '1');
      }
    }

    async function submitPassword() {
      if (!pendingSplitFile) return;
      var pw = $passwordInput.val();
      if (!pw) { $passwordError.text('กรุณากรอกรหัสผ่าน'); return; }
      setUnlockBusy(true);
      $passwordError.text('');
      try {
        var buf = await pendingSplitFile.arrayBuffer();
        var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), password: pw, isEvalSupported: false }).promise;
        var file = pendingSplitFile;
        pendingSplitFile = null;
        hidePasswordPrompt();
        await finalizeLoadedDoc(file, doc, pw);
      } catch (err) {
        if (isPasswordExceptionLocal(err)) {
          $passwordError.text('รหัสผ่านไม่ถูกต้อง ลองอีกครั้ง');
        } else {
          $passwordError.text('ไม่สามารถปลดล็อกไฟล์นี้ได้');
        }
      } finally {
        setUnlockBusy(false);
      }
    }
    $btnUnlock.on('click', submitPassword);
    $passwordInput.on('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitPassword(); }
    });

    async function finalizeLoadedDoc(file, doc, password) {
      var baseName = file.name.replace(/\.pdf$/i, '') || 'document';
      splitState.pdf = { file: file, doc: doc, pageCount: doc.numPages, baseName: baseName, size: file.size, password: password || null };
      await renderSummary();
      $panel.css('display', 'block');
      setSplitStatus('', 'neutral');
      $('#split-ranges').val('');
    }

    async function renderSummary() {
      $docName.text(splitState.pdf.file.name);
      $docPages.text(splitState.pdf.pageCount + ' หน้า');
      $docSize.text(formatSize(splitState.pdf.size));
      $docLockNote.css('display', splitState.pdf.password ? 'flex' : 'none');
      $docThumb.empty();
      try {
        var canvas = await renderPageToCanvas(splitState.pdf.doc, 1, 0.3);
        $(canvas).addClass('w-full h-full object-cover block');
        $docThumb.append(canvas);
      } catch (e) { /* thumbnail is best-effort */ }
      $docCard.css('display', 'flex');
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $docCard.find('#split-doc-clear').on('click', function () {
      splitState.pdf = null;
      pendingSplitFile = null;
      $docCard.css('display', 'none');
      hidePasswordPrompt();
      $panel.css('display', 'none');
      setSplitStatus('', 'neutral');
    });

    $btnSplit.on('click', async function () {
      if (!splitState.pdf) return;
      if (!window.PDFLib) { setSplitStatus('ไม่สามารถโหลดไลบรารีแยกไฟล์ PDF ได้ ลองรีเฟรชหน้านี้', 'bad'); return; }
      var mode = $('input[name="split-mode"]:checked').val();
      var groups;
      try {
        groups = mode === 'each'
          ? range(1, splitState.pdf.pageCount).map(function (p) { return [p]; })
          : parsePageGroups($('#split-ranges').val(), splitState.pdf.pageCount);
      } catch (err) { setSplitStatus(err.message, 'bad'); return; }

      setSplitBusy(true);
      try {
        var srcBytes = await splitState.pdf.file.arrayBuffer();
        var srcDoc = await PDFLib.PDFDocument.load(srcBytes, { password: splitState.pdf.password || '', ignoreEncryption: true });
        var files = [];
        for (var i = 0; i < groups.length; i++) {
          updateSplitProgress(i, groups.length);
          var group = groups[i];
          var newDoc = await PDFLib.PDFDocument.create();
          var indices = group.map(function (p) { return p - 1; });
          var copied = await newDoc.copyPages(srcDoc, indices);
          copied.forEach(function (p) { newDoc.addPage(p); });
          var bytes = await newDoc.save();
          var label = group.length === 1 ? ('page-' + pad(group[0], splitState.pdf.pageCount)) : ('p' + group[0] + '-' + group[group.length - 1]);
          files.push({ name: splitState.pdf.baseName + '-' + label + '.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) });
        }
        updateSplitProgress(groups.length, groups.length);
        var res = await deliverFiles(files, splitState.pdf.baseName + '-split');
        setSplitStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setSplitStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setSplitBusy(false);
      }
    });
  }

  // ---------- Merge ----------
  // Wires up the merge view once its markup (views/merge.html) has been
  // fetched and mounted — see mergeViewReady above. Supports multiple files,
  // reordering, removing, and per-file password unlock for encrypted PDFs.
  function initMergeView() {
    var $mergeDropzone = $('#merge-dropzone');
    var $mergeFileInput = $('#merge-file-input');
    var $mergeUploadError = $('#merge-upload-error');
    var $mergeList = $('#merge-list');
    var $btnMerge = $('#btn-merge');
    var $mergeCount = $('#merge-count');
    var $mergeProgress = $('#merge-progress');
    var $mergeStatusEl = $('#merge-status');
    var mergeItems = []; // { file, pageCount, password, locked, error }

    function setMergeStatus(msg, kind) {
      $mergeStatusEl.text(msg || '');
      $mergeStatusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $mergeStatusEl.addClass('text-good');
      else if (kind === 'bad') $mergeStatusEl.addClass('text-bad');
      else $mergeStatusEl.addClass('text-inksoft');
    }

    function mergeReady() {
      return mergeItems.length >= 2 && mergeItems.every(function (it) { return !it.locked; });
    }

    function renderMergeList() {
      $mergeList.empty();
      mergeItems.forEach(function (item, idx) {
        var $row = $('<div>').attr({ draggable: 'true', 'data-index': idx })
          .addClass('flex items-center gap-2 bg-surface border border-line rounded-xl pl-1.5 pr-3 py-2.5 shadow-sm transition-opacity duration-150');
        var $grip = $('<span>').addClass('flex-none w-5 flex items-center justify-center text-inkfaint cursor-grab active:cursor-grabbing')
          .append($('<i>').addClass('bi bi-grip-vertical text-base leading-none'));
        var $badge = $('<span>').attr('draggable', 'false').addClass('flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-accentsoft text-accent')
          .append($('<i>').addClass('bi bi-file-earmark-pdf text-base leading-none'));
        var $meta = $('<div>').attr('draggable', 'false').addClass('flex-1 min-w-0');
        $meta.append($('<div>').addClass('font-semibold text-[13px] truncate').text(item.file.name));

        if (item.locked) {
          var $pwInput = $('<input>').attr({ type: 'password', placeholder: 'รหัสผ่าน', autocomplete: 'off' })
            .addClass('flex-1 min-w-0 px-2 py-1 rounded-lg border border-line bg-surface2 text-ink text-[12px] focus:outline focus:outline-2 focus:outline-accent focus:outline-offset-1');
          var $unlockBtn = $('<button>').attr('type', 'button')
            .addClass('flex-none px-2.5 py-1 rounded-lg bg-accent text-accentink text-[12px] font-bold cursor-pointer hover:bg-accentdeep')
            .text('ปลดล็อก');
          var $lockRow = $('<div>').addClass('flex items-center gap-1.5 mt-1.5').append($pwInput, $unlockBtn);
          $meta.append($lockRow);
          if (item.error) $meta.append($('<div>').addClass('text-[11px] text-bad mt-1').text(item.error));
          $unlockBtn.on('click', function () { unlockItem(idx, $pwInput.val()); });
          $pwInput.on('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); unlockItem(idx, $pwInput.val()); } });
        } else {
          $meta.append($('<div>').addClass('text-[11.5px] text-inksoft').text(item.pageCount + ' หน้า · ' + formatSize(item.file.size)));
        }

        var $upBtn = $('<button>').attr('type', 'button')
          .addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-ink hover:bg-surface2 disabled:opacity-30 disabled:pointer-events-none')
          .prop('disabled', idx === 0)
          .append($('<i>').addClass('bi bi-chevron-up text-sm leading-none'))
          .on('click', function () { moveItem(idx, -1); });
        var $downBtn = $('<button>').attr('type', 'button')
          .addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-ink hover:bg-surface2 disabled:opacity-30 disabled:pointer-events-none')
          .prop('disabled', idx === mergeItems.length - 1)
          .append($('<i>').addClass('bi bi-chevron-down text-sm leading-none'))
          .on('click', function () { moveItem(idx, 1); });
        var $removeBtn = $('<button>').attr('type', 'button')
          .addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-bad hover:bg-badsoft')
          .append($('<i>').addClass('bi bi-x-lg text-sm leading-none'))
          .on('click', function () { removeItem(idx); });
        var $actions = $('<div>').attr('draggable', 'false').addClass('flex items-center gap-1 flex-none').append($upBtn, $downBtn, $removeBtn);

        $row.append($grip, $badge, $meta, $actions);
        $mergeList.append($row);
      });
      $mergeCount.text(mergeItems.length);
      $btnMerge.prop('disabled', !mergeReady());
    }

    function moveItem(idx, dir) {
      var target = idx + dir;
      if (target < 0 || target >= mergeItems.length) return;
      var tmp = mergeItems[idx];
      mergeItems[idx] = mergeItems[target];
      mergeItems[target] = tmp;
      renderMergeList();
    }

    // Drag-to-reorder: rows carry draggable="true" + data-index; buttons and
    // the password field opt out via draggable="false" so clicking them
    // doesn't hijack the drag gesture. Delegated once on the list container
    // since rows are torn down and rebuilt on every renderMergeList() call.
    $mergeList
      .on('dragstart', '[data-index]', function (e) {
        e.originalEvent.dataTransfer.effectAllowed = 'move';
        e.originalEvent.dataTransfer.setData('text/plain', String($(this).data('index')));
        $(this).addClass('opacity-40');
      })
      .on('dragend', '[data-index]', function () {
        $(this).removeClass('opacity-40');
        $mergeList.children().removeClass('border-accent');
      })
      .on('dragover', '[data-index]', function (e) {
        e.preventDefault();
        e.originalEvent.dataTransfer.dropEffect = 'move';
        $(this).addClass('border-accent');
      })
      .on('dragleave', '[data-index]', function () {
        $(this).removeClass('border-accent');
      })
      .on('drop', '[data-index]', function (e) {
        e.preventDefault();
        $(this).removeClass('border-accent');
        var fromIdx = Number(e.originalEvent.dataTransfer.getData('text/plain'));
        var toIdx = $(this).data('index');
        if (isNaN(fromIdx) || fromIdx === toIdx) return;
        var moved = mergeItems.splice(fromIdx, 1)[0];
        mergeItems.splice(toIdx, 0, moved);
        renderMergeList();
      });

    function removeItem(idx) {
      mergeItems.splice(idx, 1);
      renderMergeList();
    }

    function isPasswordExceptionLocal(err) {
      return !!err && (err.name === 'PasswordException' || /password/i.test(err.message || ''));
    }

    async function unlockItem(idx, pw) {
      var item = mergeItems[idx];
      if (!pw) { item.error = 'กรุณากรอกรหัสผ่าน'; renderMergeList(); return; }
      try {
        var buf = await item.file.arrayBuffer();
        var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), password: pw, isEvalSupported: false }).promise;
        item.pageCount = doc.numPages;
        item.password = pw;
        item.locked = false;
        item.error = null;
      } catch (err) {
        item.error = isPasswordExceptionLocal(err) ? 'รหัสผ่านไม่ถูกต้อง' : 'ไม่สามารถปลดล็อกไฟล์นี้ได้';
      }
      renderMergeList();
    }

    async function addMergeFiles(fileList) {
      $mergeUploadError.text('');
      if (!window.pdfjsLib) { $mergeUploadError.text('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้'); return; }
      var files = Array.prototype.filter.call(fileList, function (f) {
        return f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      });
      if (!files.length) { $mergeUploadError.text('รองรับเฉพาะไฟล์ PDF เท่านั้น'); return; }
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var item = { file: file, pageCount: null, password: null, locked: false, error: null };
        try {
          var buf = await file.arrayBuffer();
          var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
          item.pageCount = doc.numPages;
        } catch (err) {
          if (isPasswordExceptionLocal(err)) {
            item.locked = true;
          } else {
            $mergeUploadError.text('ไม่สามารถอ่านไฟล์ "' + file.name + '" ได้ ไฟล์อาจเสียหาย');
            continue;
          }
        }
        mergeItems.push(item);
      }
      renderMergeList();
    }

    $mergeDropzone.on('click', function () { $mergeFileInput.trigger('click'); });
    $mergeDropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $mergeFileInput.trigger('click'); }
    });
    $mergeDropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $mergeDropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $mergeDropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $mergeDropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $mergeDropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files.length) addMergeFiles(dt.files);
    });
    $mergeFileInput.on('change', function () {
      if ($mergeFileInput[0].files.length) addMergeFiles($mergeFileInput[0].files);
      $mergeFileInput.val('');
    });

    function setMergeBusy(busy) {
      $btnMerge.prop('disabled', busy || !mergeReady());
      $btnMerge.toggleClass('busy', busy);
      $btnMerge.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $mergeProgress.toggleClass('hidden', !busy);
      if (!busy) $mergeProgress.find('.progress-fill').css('width', '0%');
    }
    function updateMergeProgress(done, total) {
      $mergeProgress.find('.progress-fill').css('width', Math.round((done / total) * 100) + '%');
      setMergeStatus('กำลังรวมไฟล์ ' + done + '/' + total + '…', 'neutral');
    }

    $btnMerge.on('click', async function () {
      if (!mergeReady()) return;
      if (!window.PDFLib) { setMergeStatus('ไม่สามารถโหลดไลบรารีรวมไฟล์ PDF ได้ ลองรีเฟรชหน้านี้', 'bad'); return; }
      setMergeBusy(true);
      setMergeStatus('', 'neutral');
      try {
        var mergedDoc = await PDFLib.PDFDocument.create();
        for (var i = 0; i < mergeItems.length; i++) {
          updateMergeProgress(i, mergeItems.length);
          var item = mergeItems[i];
          var bytes = await item.file.arrayBuffer();
          var srcDoc = await PDFLib.PDFDocument.load(bytes, { password: item.password || '', ignoreEncryption: true });
          var indices = srcDoc.getPageIndices();
          var copied = await mergedDoc.copyPages(srcDoc, indices);
          copied.forEach(function (p) { mergedDoc.addPage(p); });
        }
        updateMergeProgress(mergeItems.length, mergeItems.length);
        var mergedBytes = await mergedDoc.save();
        var res = await deliverFiles([{ name: 'merged.pdf', blob: new Blob([mergedBytes], { type: 'application/pdf' }) }], 'merged');
        setMergeStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setMergeStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setMergeBusy(false);
      }
    });
  }

  // ---------- Convert files ----------
  // Wires up the "แปลงไฟล์" view once its markup (views/convert-files.html)
  // has been fetched and mounted — see convertFilesViewReady above. One
  // generic upload/convert panel (#convert-stage) is reconfigured by the
  // PAIRS table below instead of duplicating markup per from/to pair.
  //
  // Every "-> PDF" conversion renders real DOM into the off-screen
  // #convert-render element and rasterizes it with html2canvas before
  // slicing it across PDF pages (renderElementToPdf) — deliberately not
  // jsPDF's native vector text, which only ships Latin fonts and would
  // break on Thai content. Routing everything through the browser's own
  // text rendering keeps Thai working everywhere without embedding a font.
  // Styled replacement for a native <select>: the OS-drawn option popup can't
  // be themed, so a listbox is rendered next to the (visually hidden) select,
  // which stays the value source and still fires 'change'. Applied to every
  // <select> automatically (see the observer below), so views need no wiring.
  var enhancedSelectSeq = 0;
  function enhanceSelect(selectEl) {
    if (selectEl._enhancedSelect) return selectEl._enhancedSelect;
    var $select = $(selectEl);
    var uid = (selectEl.id || 'select-' + (++enhancedSelectSeq)) + '-dd';
    // Full-width form fields keep the large size; inline toolbar selects get a compact one.
    var full = $select.hasClass('w-full');
    var passClasses = ($select.attr('class') || '').split(/\s+/).filter(function (c) { return /^(max-w-|min-w-|font-mono$)/.test(c); }).join(' ');

    var $label = selectEl.id ? $('label[for="' + selectEl.id + '"]') : $();
    if (!$label.length) $label = $select.closest('label');
    var ariaLabel = $select.attr('aria-label');
    var labelId = null;
    if (!ariaLabel && $label.length) {
      if (!$label.attr('id')) $label.attr('id', uid + '-label');
      labelId = $label.attr('id');
    }

    var $wrap = $('<div>').addClass('relative ' + (full ? 'w-full' : 'inline-block min-w-0 ' + passClasses));
    var $btn = $('<button>').attr({ type: 'button', id: uid + '-btn', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': uid + '-list' })
      .addClass('w-full flex items-center justify-between border border-line bg-surface text-ink font-semibold text-left cursor-pointer transition-colors duration-150 hover:border-accent focus:outline-none focus-visible:ring-4 focus-visible:ring-accentsoft focus-visible:border-accent disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-line')
      .addClass(full ? 'gap-2 pl-3.5 pr-3 py-2.5 rounded-xl text-[13.5px] shadow-sm' : 'gap-1.5 pl-2.5 pr-2 py-1.5 rounded-lg text-[12.5px]')
      .addClass(/font-mono/.test(passClasses) ? 'font-mono' : '');
    if (ariaLabel) $btn.attr('aria-label', ariaLabel);
    else if (labelId) $btn.attr('aria-labelledby', labelId + ' ' + uid + '-btn');
    var $btnText = $('<span>').addClass('flex-1 min-w-0 truncate');
    var $chev = $('<i>').addClass('bi bi-chevron-down text-[11px] leading-none text-inksoft transition-transform duration-150');
    $btn.append($btnText, $chev);
    var $list = $('<ul>').attr({ id: uid + '-list', role: 'listbox', tabindex: -1, hidden: true })
      .addClass('absolute z-50 max-h-72 overflow-auto p-1.5 rounded-xl border border-line bg-surface shadow-xl animate-fade-in focus:outline-none whitespace-nowrap')
      .addClass(full ? 'left-0 right-0' : 'min-w-full w-max max-w-[min(360px,90vw)]');
    if (ariaLabel) $list.attr('aria-label', ariaLabel);
    else if (labelId) $list.attr('aria-labelledby', labelId);
    $wrap.append($btn, $list);
    $select.addClass('sr-only').attr({ tabindex: -1, 'aria-hidden': 'true' }).after($wrap);

    var activeIdx = -1;
    function options() { return $select.children('option'); }

    // "Excel (.xls, .xlsx)" -> main "Excel", sub ".xls, .xlsx" shown muted on the right.
    function splitLabel(text) {
      var m = /^(.*?)\s*\((.*)\)\s*$/.exec(text);
      return m ? { main: m[1], sub: m[2] } : { main: text, sub: '' };
    }

    function setActive(i) {
      var $items = $list.children('li');
      if (!$items.length) return;
      activeIdx = Math.max(0, Math.min(i, $items.length - 1));
      $items.removeClass('bg-accentsoft').eq(activeIdx).addClass('bg-accentsoft');
      $list.attr('aria-activedescendant', $items.eq(activeIdx).attr('id'));
      var el = $items[activeIdx];
      if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
    }

    function refresh() {
      var val = $select.val();
      $list.empty();
      options().each(function (i) {
        var parts = splitLabel($(this).text());
        var selected = this.value === val;
        var $li = $('<li>').attr({ id: uid + '-opt-' + i, role: 'option', 'aria-selected': selected ? 'true' : 'false', 'aria-disabled': this.disabled ? 'true' : null, 'data-value': this.value })
          .addClass('flex items-center gap-2 rounded-lg select-none transition-colors duration-100')
          .addClass(full ? 'px-3 py-2 text-[13px]' : 'px-2.5 py-1.5 text-[12.5px]')
          .addClass(this.disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer')
          .addClass(selected ? 'text-accentdeep font-bold' : 'text-ink font-semibold')
          .append(
            $('<i>').addClass('bi bi-check-lg text-sm leading-none w-4 flex-none ' + (selected ? '' : 'invisible')),
            $('<span>').addClass('flex-1 min-w-0 truncate').text(parts.main),
            parts.sub ? $('<span>').addClass('flex-none ml-3 text-[11.5px] font-medium text-inkfaint').text(parts.sub) : null
          );
        $list.append($li);
      });
      var $cur = options().filter(':selected');
      var cur = splitLabel($cur.text());
      $btnText.empty().append(
        $('<span>').text(cur.main),
        cur.sub ? $('<span>').addClass('ml-1.5 text-[11.5px] font-medium text-inkfaint').text(cur.sub) : null
      );
      $btn.prop('disabled', selectEl.disabled || !options().length);
      if ($btn.prop('disabled')) close(false);
    }

    function isOpen() { return !$list.prop('hidden'); }
    function open() {
      if (isOpen()) return;
      $(document).trigger('enhanced-select-open', [uid]);
      $list.prop('hidden', false);
      $btn.attr('aria-expanded', 'true');
      $chev.addClass('rotate-180');
      $btn.addClass('border-accent');
      // Flip up / align right when the menu would run off the viewport.
      $list.removeClass('bottom-full mb-1.5 right-0').addClass('top-full mt-1.5 left-0');
      if (full) $list.addClass('right-0');
      var r = $list[0].getBoundingClientRect();
      var b = $btn[0].getBoundingClientRect();
      if (r.bottom > window.innerHeight && b.top > window.innerHeight - b.bottom) $list.removeClass('top-full mt-1.5').addClass('bottom-full mb-1.5');
      if (!full && r.right > window.innerWidth) $list.removeClass('left-0').addClass('right-0');
      setActive(Math.max(0, options().index(options().filter(':selected'))));
      $list.trigger('focus');
    }
    function close(refocus) {
      if (!isOpen()) return;
      $list.prop('hidden', true);
      $btn.attr('aria-expanded', 'false');
      $chev.removeClass('rotate-180');
      $btn.removeClass('border-accent');
      if (refocus) $btn.trigger('focus');
    }
    function choose(i) {
      var $opt = options().eq(i);
      if (!$opt.length || $opt.prop('disabled')) return;
      var changed = $select.val() !== $opt.val();
      $select.val($opt.val());
      refresh();
      close(true);
      if (changed) $select.trigger('change');
    }

    $btn.on('click', function () { if (isOpen()) close(false); else open(); });
    $btn.on('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
    // preventDefault stops a wrapping <label> from forwarding the click to the hidden select.
    $btn.on('click', function (e) { e.preventDefault(); });
    $list.on('click', function (e) { e.preventDefault(); });
    $list.on('click', 'li', function () { choose($(this).index()); });
    // Label clicks / programmatic focus land on the hidden select; hand focus to the button.
    $select.on('focus', function () { if (!$btn.prop('disabled')) $btn.trigger('focus'); });
    $list.on('mousemove', 'li', function () { if ($(this).index() !== activeIdx) setActive($(this).index()); });
    $list.on('keydown', function (e) {
      var n = $list.children('li').length;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
      else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
      else if (e.key === 'End') { e.preventDefault(); setActive(n - 1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(activeIdx); }
      else if (e.key === 'Escape') { e.preventDefault(); close(true); }
      else if (e.key === 'Tab') { close(false); }
    });
    $(document).on('mousedown', function (e) { if (!$wrap[0].contains(e.target)) close(false); });
    // Only one dropdown open at a time.
    $(document).on('enhanced-select-open', function (e, openUid) { if (openUid !== uid) close(false); });
    // Keep in sync when code replaces options or toggles disabled (.empty/.append/.prop).
    new MutationObserver(refresh).observe(selectEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    $select.on('change', refresh);

    refresh();
    selectEl._enhancedSelect = { refresh: refresh };
    return selectEl._enhancedSelect;
  }

  // Programmatic $select.val(x) fires no event, so refresh the styled dropdown from the valHook.
  (function () {
    var hook = $.valHooks.select;
    var origSet = hook && hook.set;
    if (!origSet) return;
    hook.set = function (elem, value) {
      var ret = origSet.call(this, elem, value);
      if (elem._enhancedSelect) elem._enhancedSelect.refresh();
      return ret;
    };
  })();

  // Enhance selects already in the page and any that views mount later.
  $('select').each(function () { enhanceSelect(this); });
  new MutationObserver(function (records) {
    records.forEach(function (rec) {
      $(rec.addedNodes).each(function () {
        if (this.nodeType !== 1) return;
        if (this.tagName === 'SELECT') { enhanceSelect(this); return; }
        var found = this.getElementsByTagName('select');
        for (var i = 0; i < found.length; i++) enhanceSelect(found[i]);
      });
    });
  }).observe(document.body, { childList: true, subtree: true });

  function initConvertFilesView() {
    var $fromSelect = $('#convert-from');
    var $toSelect = $('#convert-to');
    var $stage = $('#convert-stage');
    var $stageDisabled = $('#convert-stage-disabled');
    var $stageAlias = $('#convert-stage-alias');
    var $dropzone = $('#convert-dropzone');
    var $dropzoneTitle = $('#convert-dropzone-title');
    var $dropzoneHint = $('#convert-dropzone-hint');
    var $fileInput = $('#convert-file-input');
    var $uploadError = $('#convert-upload-error');
    var $fileList = $('#convert-file-list');
    var $btnRun = $('#btn-convert-run');
    var $runLabel = $('#convert-run-label');
    var $progress = $('#convert-stage-progress');
    var $statusEl = $('#convert-stage-status');
    var $render = $('#convert-render');

    var items = []; // currently staged files for the active pair: { file, url }

    var TO_OPTIONS = {
      excel: [{ value: 'pdf', label: 'PDF' }, { value: 'markdown', label: 'Markdown (.md)' }, { value: 'text', label: 'ข้อความ (.txt)' }, { value: 'csv', label: 'CSV (.csv)' }],
      powerpoint: [{ value: 'pdf', label: 'PDF' }],
      image: [
        { value: 'pdf', label: 'PDF' },
        { value: 'jpg', label: 'JPG' },
        { value: 'png', label: 'PNG' },
        { value: 'webp', label: 'WebP' }
      ],
      html: [{ value: 'pdf', label: 'PDF' }],
      text: [{ value: 'pdf', label: 'PDF' }],
      pdf: [
        { value: 'word', label: 'Word (.docx)' },
        { value: 'excel', label: 'Excel (.xlsx)' },
        { value: 'markdown', label: 'Markdown (.md)' },
        { value: 'powerpoint', label: 'PowerPoint (.pptx)' },
        { value: 'image', label: 'รูปภาพ (JPG/PNG)' }
      ]
    };

    function escapeXml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    }
    function escapeHtml(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function loadImageEl(url) {
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { reject(new Error('โหลดรูปภาพไม่สำเร็จ')); };
        img.src = url;
      });
    }

    // Shared html2canvas -> jsPDF pipeline: rasterizes `el` into one tall
    // image, then slices it across successive A4 pages by shifting the
    // image's vertical offset each page (the standard technique for turning
    // an arbitrarily-tall HTML render into a paginated PDF).
    async function renderElementToPdf(el) {
      var canvas = await window.html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });
      var imgData = canvas.toDataURL('image/jpeg', 0.92);
      var pdf = new window.jspdf.jsPDF({ unit: 'pt', format: 'a4' });
      var pageWidth = pdf.internal.pageSize.getWidth();
      var pageHeight = pdf.internal.pageSize.getHeight();
      var imgWidth = pageWidth;
      var imgHeight = canvas.height * (imgWidth / canvas.width);
      var heightLeft = imgHeight;
      var position = 0;
      pdf.addImage(imgData, 'JPEG', 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;
      while (heightLeft > 0) {
        position -= pageHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }
      return new Blob([pdf.output('arraybuffer')], { type: 'application/pdf' });
    }

    async function readWorkbook(file) {
      if (!window.XLSX) throw new Error('ไม่สามารถโหลดไลบรารีอ่าน Excel ได้ ลองรีเฟรชหน้านี้');
      if (/\.csv$/i.test(file.name)) {
        var text = await file.text();
        return XLSX.read(text, { type: 'string' });
      }
      var buf = await file.arrayBuffer();
      return XLSX.read(buf, { type: 'array' });
    }
    function sheetToRows(ws) {
      return XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
    }

    function validateExcelFile(file) {
      return /\.(xlsx|xls|csv)$/i.test(file.name) ? null : 'รองรับเฉพาะไฟล์ .xlsx, .xls, .csv เท่านั้น';
    }
    function validatePdfFile(file) {
      return /\.pdf$/i.test(file.name) ? null : 'รองรับเฉพาะไฟล์ .pdf เท่านั้น';
    }

    var IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.bmp';
    function validateImageFile(file) {
      return (/^image\/(jpeg|png|webp|gif|bmp)$/.test(file.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name))
        ? null : 'รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WebP, GIF, BMP) เท่านั้น';
    }
    // Draws the decoded source image onto a same-size canvas — normalizes
    // every source format (including ones jsPDF/toBlob can't read directly,
    // like GIF/BMP) into pixel data any target format can be encoded from.
    async function loadImageAsCanvas(url) {
      var img = await loadImageEl(url);
      var canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      return { canvas: canvas, ctx: canvas.getContext('2d'), img: img };
    }

    // ----- run handlers: each takes plain File[] (+ onProgress) and
    // resolves to an array of { name, blob } handed to deliverFiles -----

    async function runExcelToPdf(files, onProgress) {
      if (!window.jspdf || !window.jspdf.jsPDF || !window.html2canvas) throw new Error('ไม่สามารถโหลดไลบรารีสร้าง PDF ได้ ลองรีเฟรชหน้านี้');
      var out = [];
      for (var i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        var file = files[i];
        var wb = await readWorkbook(file);
        var html = '<div style="font-family: Arial, sans-serif; padding:24px;">';
        wb.SheetNames.forEach(function (name) {
          var rows = sheetToRows(wb.Sheets[name]);
          html += '<h3 style="margin:0 0 8px;">' + escapeHtml(name) + '</h3>';
          html += '<table style="border-collapse:collapse; width:100%; margin-bottom:24px; font-size:12px;">';
          rows.forEach(function (row, rIdx) {
            html += '<tr>';
            row.forEach(function (cell) {
              var tag = rIdx === 0 ? 'th' : 'td';
              html += '<' + tag + ' style="border:1px solid #999; padding:4px 6px; text-align:left;' + (rIdx === 0 ? 'background:#eee;' : '') + '">' + escapeHtml(cell) + '</' + tag + '>';
            });
            html += '</tr>';
          });
          html += '</table>';
        });
        html += '</div>';
        $render.empty();
        $render[0].innerHTML = html;
        var blob = await renderElementToPdf($render[0]);
        $render.empty();
        var baseName = file.name.replace(/\.(xlsx|xls|csv)$/i, '') || 'sheet';
        out.push({ name: baseName + '.pdf', blob: blob });
      }
      onProgress(files.length, files.length);
      return out;
    }

    async function runExcelToMarkdown(files, onProgress) {
      var out = [];
      for (var i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        var file = files[i];
        var wb = await readWorkbook(file);
        var md = wb.SheetNames.map(function (name) {
          var rows = sheetToRows(wb.Sheets[name]);
          if (!rows.length) return '## ' + name + '\n\n_(ไม่มีข้อมูล)_';
          var width = rows.reduce(function (max, r) { return Math.max(max, r.length); }, 0);
          var norm = rows.map(function (r) {
            var row = r.slice();
            while (row.length < width) row.push('');
            return row.map(function (c) { return String(c).replace(/\|/g, '\\|').replace(/\n/g, ' '); });
          });
          var lines = ['| ' + norm[0].join(' | ') + ' |', '| ' + norm[0].map(function () { return '---'; }).join(' | ') + ' |'];
          for (var r = 1; r < norm.length; r++) lines.push('| ' + norm[r].join(' | ') + ' |');
          return '## ' + name + '\n\n' + lines.join('\n');
        }).join('\n\n');
        var baseName = file.name.replace(/\.(xlsx|xls|csv)$/i, '') || 'sheet';
        out.push({ name: baseName + '.md', blob: new Blob([md], { type: 'text/markdown' }) });
      }
      onProgress(files.length, files.length);
      return out;
    }

    async function runExcelToText(files, onProgress) {
      var out = [];
      for (var i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        var file = files[i];
        var wb = await readWorkbook(file);
        var text = wb.SheetNames.map(function (name) {
          var rows = sheetToRows(wb.Sheets[name]);
          var body = rows.map(function (row) { return row.join('\t'); }).join('\n');
          return '=== ' + name + ' ===\n' + body;
        }).join('\n\n');
        var baseName = file.name.replace(/\.(xlsx|xls|csv)$/i, '') || 'sheet';
        out.push({ name: baseName + '.txt', blob: new Blob([text], { type: 'text/plain' }) });
      }
      onProgress(files.length, files.length);
      return out;
    }

    async function runExcelToCsv(files, onProgress) {
      var out = [];
      for (var i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        var file = files[i];
        var wb = await readWorkbook(file);
        var baseName = file.name.replace(/\.(xlsx|xls|csv)$/i, '') || 'sheet';
        var multiSheet = wb.SheetNames.length > 1;
        wb.SheetNames.forEach(function (name) {
          var csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
          var outName = multiSheet ? baseName + '_' + name + '.csv' : baseName + '.csv';
          out.push({ name: outName, blob: new Blob([csv], { type: 'text/csv' }) });
        });
      }
      onProgress(files.length, files.length);
      return out;
    }

    async function runImageToPdf(files) {
      if (!window.jspdf || !window.jspdf.jsPDF) throw new Error('ไม่สามารถโหลดไลบรารีสร้าง PDF ได้ ลองรีเฟรชหน้านี้');
      var pdf = null;
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var url = URL.createObjectURL(file);
        try {
          var loaded = await loadImageAsCanvas(url);
          loaded.ctx.drawImage(loaded.img, 0, 0);
          var w = loaded.canvas.width * 0.75;
          var h = loaded.canvas.height * 0.75;
          var dataUrl = loaded.canvas.toDataURL('image/png');
          if (!pdf) {
            pdf = new window.jspdf.jsPDF({ orientation: w > h ? 'landscape' : 'portrait', unit: 'pt', format: [w, h] });
          } else {
            pdf.addPage([w, h], w > h ? 'landscape' : 'portrait');
          }
          pdf.addImage(dataUrl, 'PNG', 0, 0, w, h);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      if (!pdf) throw new Error('ไม่มีรูปภาพให้แปลง');
      return [{ name: 'images.pdf', blob: new Blob([pdf.output('arraybuffer')], { type: 'application/pdf' }) }];
    }

    var IMAGE_TARGETS = {
      jpg: { mime: 'image/jpeg', ext: 'jpg' },
      png: { mime: 'image/png', ext: 'png' },
      webp: { mime: 'image/webp', ext: 'webp' }
    };
    // One runner shared by image|jpg, image|png, image|webp — differs only
    // in target mime/extension, so it's a factory instead of three near-
    // identical functions.
    function makeImageConvertRunner(target) {
      var spec = IMAGE_TARGETS[target];
      return async function (files, onProgress) {
        var out = [];
        for (var i = 0; i < files.length; i++) {
          onProgress(i, files.length);
          var file = files[i];
          var url = URL.createObjectURL(file);
          try {
            var loaded = await loadImageAsCanvas(url);
            if (target === 'jpg') {
              // JPEG has no alpha channel — fill white first so a
              // transparent PNG/WebP source doesn't turn black.
              loaded.ctx.fillStyle = '#ffffff';
              loaded.ctx.fillRect(0, 0, loaded.canvas.width, loaded.canvas.height);
            }
            loaded.ctx.drawImage(loaded.img, 0, 0);
            var blob = await new Promise(function (resolve, reject) {
              loaded.canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('แปลงรูปภาพล้มเหลว')); }, spec.mime, 0.92);
            });
            var baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
            out.push({ name: baseName + '.' + spec.ext, blob: blob });
          } finally {
            URL.revokeObjectURL(url);
          }
        }
        onProgress(files.length, files.length);
        return out;
      };
    }

    // The uploaded HTML is rendered inside this page (html2canvas needs a live
    // DOM), so drop anything that can run script, navigate, or embed content.
    var HTML_PDF_DROP_SELECTOR = 'script,iframe,frame,frameset,object,embed,applet,meta,link,base,form,template,portal,animate,set,animateMotion,animateTransform,use,foreignObject';
    var HTML_PDF_URL_ATTRS = { href: 1, src: 1, srcset: 1, action: 1, formaction: 1, poster: 1, background: 1, 'xlink:href': 1, ping: 1, data: 1, codebase: 1 };
    function sanitizeHtmlForPdf(doc) {
      Array.prototype.forEach.call(doc.querySelectorAll(HTML_PDF_DROP_SELECTOR), function (el) { el.remove(); });
      Array.prototype.forEach.call(doc.querySelectorAll('*'), function (el) {
        Array.prototype.slice.call(el.attributes).forEach(function (attr) {
          var name = attr.name.toLowerCase();
          if (name.indexOf('on') === 0 || name === 'srcdoc') { el.removeAttribute(attr.name); return; }
          if (!HTML_PDF_URL_ATTRS[name]) return;
          // Browsers ignore control chars and whitespace inside a URL scheme.
          var v = attr.value.replace(/[\u0000- \u007f-\u009f]/g, '').toLowerCase();
          if (/^(javascript|vbscript|data):/.test(v) && !/^data:image\//.test(v)) el.removeAttribute(attr.name);
        });
      });
    }

    async function runHtmlToPdf(files) {
      if (!window.jspdf || !window.jspdf.jsPDF || !window.html2canvas) throw new Error('ไม่สามารถโหลดไลบรารีสร้าง PDF ได้ ลองรีเฟรชหน้านี้');
      var file = files[0];
      var text = await file.text();
      var parsed = new DOMParser().parseFromString(text, 'text/html');
      sanitizeHtmlForPdf(parsed);
      $render.empty();
      // Import the sanitized nodes directly; re-serializing through innerHTML can re-parse into different markup.
      Array.prototype.forEach.call(parsed.body.childNodes, function (n) { $render[0].appendChild(document.importNode(n, true)); });
      var blob = await renderElementToPdf($render[0]);
      $render.empty();
      var baseName = file.name.replace(/\.html?$/i, '') || 'page';
      return [{ name: baseName + '.pdf', blob: blob }];
    }

    async function runTextToPdf(files, onProgress) {
      if (!window.jspdf || !window.jspdf.jsPDF || !window.html2canvas) throw new Error('ไม่สามารถโหลดไลบรารีสร้าง PDF ได้ ลองรีเฟรชหน้านี้');
      var out = [];
      for (var i = 0; i < files.length; i++) {
        onProgress(i, files.length);
        var file = files[i];
        var text = await file.text();
        $render.empty();
        $render[0].innerHTML = '<pre style="margin:0; padding:32px; white-space:pre-wrap; word-break:break-word; font-family:inherit; font-size:13px; line-height:1.6;"></pre>';
        $render.find('pre').text(text);
        var blob = await renderElementToPdf($render[0]);
        $render.empty();
        var baseName = file.name.replace(/\.txt$/i, '') || 'text';
        out.push({ name: baseName + '.pdf', blob: blob });
      }
      onProgress(files.length, files.length);
      return out;
    }

    // ----- PDF -> Word -----
    // Rebuilds each PDF page as flowing Word paragraphs (one Word section per
    // PDF page, same page size). Runs keep font/size/bold/italic/colour, lines
    // are re-joined into paragraphs, and images are placed in reading order;
    // large page-covering images are anchored behind text at their exact spot.
    // Hand-rolled OOXML via JSZip, so no docx-authoring library is needed.

    var DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    var THAI_CHAR_RE = /[฀-๿]/;

    // Keys are PostScript names lowercased with subset tag, style suffix and
    // "PSMT"/"MT" already stripped.
    var PDF_FONT_NAMES = {
      arial: 'Arial', helvetica: 'Arial', timesnewroman: 'Times New Roman', times: 'Times New Roman',
      couriernew: 'Courier New', courier: 'Courier New', calibri: 'Calibri', cambria: 'Cambria',
      tahoma: 'Tahoma', verdana: 'Verdana', georgia: 'Georgia', garamond: 'Garamond',
      segoeui: 'Segoe UI', trebuchetms: 'Trebuchet MS', comicsansms: 'Comic Sans MS',
      microsoftsansserif: 'Microsoft Sans Serif', bookantiqua: 'Book Antiqua', centurygothic: 'Century Gothic',
      consolas: 'Consolas', symbol: 'Symbol', wingdings: 'Wingdings', wingdings2: 'Wingdings 2', wingdings3: 'Wingdings 3',
      webdings: 'Webdings',
      thsarabunnew: 'TH Sarabun New', thsarabunpsk: 'TH SarabunPSK', thsarabunit9: 'TH SarabunIT๙',
      sarabun: 'Sarabun', angsananew: 'Angsana New', angsanaupc: 'AngsanaUPC', cordianew: 'Cordia New',
      cordiaupc: 'CordiaUPC', browallianew: 'Browallia New', leelawadee: 'Leelawadee', leelawadeeui: 'Leelawadee UI'
    };

    function sanitizeXmlText(s) {
      return String(s).replace(/[\t\n\r]/g, ' ').replace(/[\u0000-\u001F￾￿]/g, '');
    }
    function ptToTwip(pt) { return Math.round(pt * 20); }
    function ptToEmu(pt) { return Math.round(pt * 12700); }
    function clampNum(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

    function cleanPdfFontName(raw) {
      if (!raw) return null;
      var name = sanitizeXmlText(raw).replace(/^[A-Z]{6}\+/, '').split(/[,-]/)[0];
      var stripped = name.replace(/(Bold|Italic|Oblique|Regular|Roman|Medium|Light|Black|SemiBold|Semibold|Demi)+$/, '');
      if (stripped) name = stripped;
      name = name.replace(/(PSMT|MT)$/, '');
      var key = name.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (PDF_FONT_NAMES[key]) return PDF_FONT_NAMES[key];
      name = name.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').trim();
      return name ? name.slice(0, 31) : null;
    }

    // Font objects only reach commonObjs after getOperatorList(), which
    // runPdfToWord always calls before reading text content.
    function getPdfFontInfo(page, styles, fontName, cache) {
      if (cache[fontName]) return cache[fontName];
      var font = null;
      try { if (page.commonObjs.has(fontName)) font = page.commonObjs.get(fontName); } catch (e) { font = null; }
      var rawName = (font && font.name) || '';
      var generic = styles && styles[fontName] ? styles[fontName].fontFamily : '';
      var family = cleanPdfFontName(rawName);
      if (!family) family = generic === 'serif' ? 'Times New Roman' : generic === 'monospace' ? 'Courier New' : null;
      var info = {
        family: family,
        bold: !!(font && (font.bold || font.black)) || /bold|black|heavy|semibold|demi/i.test(rawName),
        italic: !!(font && font.italic) || /italic|oblique/i.test(rawName)
      };
      cache[fontName] = info;
      return info;
    }

    function pdfColorToHex(args) {
      if (typeof args[0] === 'string') return args[0].replace('#', '').toUpperCase();
      var hex = '';
      for (var i = 0; i < 3; i++) hex += ('0' + clampNum(Math.round(args[i] || 0), 0, 255).toString(16)).slice(-2);
      return hex.toUpperCase();
    }

    function unitSquareBox(m) {
      var xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
      var ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
      var x = Math.min.apply(null, xs), y = Math.min.apply(null, ys);
      return { x: x, y: y, w: Math.max.apply(null, xs) - x, h: Math.max.apply(null, ys) - y };
    }

    // Replays the operator list to recover what getTextContent() drops:
    // fill colour and invisible-text mode per glyph, and image placements.
    function walkPdfOperators(opList, baseTransform) {
      var OPS = pdfjsLib.OPS;
      var Util = pdfjsLib.Util;
      var state = { ctm: baseTransform.slice(), color: '000000', stroke: '000000', lineWidth: 1, dash: null, fillAlpha: 1, strokeAlpha: 1, hidden: false };
      var stack = [];
      var chars = [];
      var images = [];
      var paths = [];
      var pending = [];
      function pushState() {
        stack.push({
          ctm: state.ctm.slice(), color: state.color, stroke: state.stroke, lineWidth: state.lineWidth, dash: state.dash,
          fillAlpha: state.fillAlpha, strokeAlpha: state.strokeAlpha, hidden: state.hidden
        });
      }
      function paintPath(fill, stroke) {
        if (fill && state.fillAlpha <= 0) fill = false;
        if (stroke && state.strokeAlpha <= 0) stroke = false;
        if (pending.length && (fill || stroke) && paths.length < PDF_MAX_PATHS_PER_PAGE) {
          var scale = Math.sqrt(Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2])) || 1;
          paths.push({
            cmds: pending, fill: fill ? state.color : null, stroke: stroke ? state.stroke : null,
            fillAlpha: state.fillAlpha, strokeAlpha: state.strokeAlpha,
            lineWidth: Math.max(0.25, state.lineWidth * scale),
            // Dash lengths relative to line width, the unit DrawingML custDash uses.
            dash: state.dash ? state.dash.map(function (d) { return d / (state.lineWidth || 1); }) : null
          });
        }
        pending = [];
      }
      for (var i = 0; i < opList.fnArray.length; i++) {
        var fn = opList.fnArray[i];
        var args = opList.argsArray[i] || [];
        if (fn === OPS.save) pushState();
        else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) { if (stack.length) state = stack.pop(); }
        else if (fn === OPS.paintFormXObjectBegin) { pushState(); if (args[0]) state.ctm = Util.transform(state.ctm, args[0]); }
        // Annotation appearances (e.g. highlight markups) are drawn in their own space: ctm x transform x matrix.
        else if (fn === OPS.beginAnnotation) {
          pushState();
          if (args[2]) state.ctm = Util.transform(state.ctm, args[2]);
          if (args[3]) state.ctm = Util.transform(state.ctm, args[3]);
        }
        else if (fn === OPS.endAnnotation) { if (stack.length) state = stack.pop(); }
        else if (fn === OPS.setGState) {
          (args[0] || []).forEach(function (entry) {
            if (entry[0] === 'ca') state.fillAlpha = clampNum(+entry[1], 0, 1);
            else if (entry[0] === 'CA') state.strokeAlpha = clampNum(+entry[1], 0, 1);
          });
        }
        else if (fn === OPS.transform) state.ctm = Util.transform(state.ctm, args);
        else if (fn === OPS.setFillRGBColor) state.color = pdfColorToHex(args);
        else if (fn === OPS.setStrokeRGBColor) state.stroke = pdfColorToHex(args);
        else if (fn === OPS.setLineWidth) state.lineWidth = args[0] || 0;
        else if (fn === OPS.setDash) {
          var dashArr = Array.prototype.slice.call(args[0] || []).filter(function (d) { return d >= 0; });
          state.dash = dashArr.length && dashArr.some(function (d) { return d > 0; }) ? dashArr : null;
        }
        else if (fn === OPS.constructPath) pending = pending.concat(pdfPathCommands(args[0] || [], args[1] || [], state.ctm));
        else if (fn === OPS.stroke || fn === OPS.closeStroke) paintPath(false, true);
        else if (fn === OPS.fill || fn === OPS.eoFill) paintPath(true, false);
        else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) paintPath(true, true);
        else if (fn === OPS.endPath) pending = [];
        else if (fn === OPS.setTextRenderingMode) state.hidden = args[0] === 3 || args[0] === 7;
        else if (fn === OPS.showText || fn === OPS.showSpacedText) {
          var glyphs = args[0] || [];
          for (var g = 0; g < glyphs.length; g++) {
            var uni = glyphs[g] && glyphs[g].unicode;
            if (!uni) continue;
            Array.from(uni).forEach(function (ch) {
              if (!/\s/.test(ch)) chars.push({ ch: ch, color: state.color, hidden: state.hidden });
            });
          }
        }
        else if (fn === OPS.paintImageXObject) images.push({ objId: args[0], box: unitSquareBox(state.ctm) });
        else if (fn === OPS.paintInlineImageXObject) images.push({ data: args[0], box: unitSquareBox(state.ctm) });
      }
      return { chars: chars, images: images, paths: paths };
    }

    // Caps shape count so PDFs with outlined text don't produce a docx Word chokes on.
    var PDF_MAX_PATHS_PER_PAGE = 4000;

    // Expands a pdf.js constructPath op into page-space commands (pt, top-left origin).
    function pdfPathCommands(ops, coords, ctm) {
      var OPS = pdfjsLib.OPS;
      var Util = pdfjsLib.Util;
      var out = [];
      var j = 0;
      var cur = [0, 0];
      function pt(x, y) { return Util.applyTransform([x, y], ctm); }
      for (var k = 0; k < ops.length; k++) {
        var op = ops[k];
        if (op === OPS.moveTo) {
          cur = [coords[j], coords[j + 1]]; j += 2;
          out.push({ t: 'M', p: [pt(cur[0], cur[1])] });
        } else if (op === OPS.lineTo) {
          cur = [coords[j], coords[j + 1]]; j += 2;
          out.push({ t: 'L', p: [pt(cur[0], cur[1])] });
        } else if (op === OPS.curveTo) {
          out.push({ t: 'C', p: [pt(coords[j], coords[j + 1]), pt(coords[j + 2], coords[j + 3]), pt(coords[j + 4], coords[j + 5])] });
          cur = [coords[j + 4], coords[j + 5]]; j += 6;
        } else if (op === OPS.curveTo2) {
          out.push({ t: 'C', p: [pt(cur[0], cur[1]), pt(coords[j], coords[j + 1]), pt(coords[j + 2], coords[j + 3])] });
          cur = [coords[j + 2], coords[j + 3]]; j += 4;
        } else if (op === OPS.curveTo3) {
          out.push({ t: 'C', p: [pt(coords[j], coords[j + 1]), pt(coords[j + 2], coords[j + 3]), pt(coords[j + 2], coords[j + 3])] });
          cur = [coords[j + 2], coords[j + 3]]; j += 4;
        } else if (op === OPS.closePath) {
          out.push({ t: 'Z', p: [] });
        } else if (op === OPS.rectangle) {
          var x = coords[j], y = coords[j + 1], w = coords[j + 2], h = coords[j + 3]; j += 4;
          out.push({ t: 'M', p: [pt(x, y)] }, { t: 'L', p: [pt(x + w, y)] }, { t: 'L', p: [pt(x + w, y + h)] },
            { t: 'L', p: [pt(x, y + h)] }, { t: 'Z', p: [] });
          cur = [x, y];
        }
      }
      return out;
    }

    // Text items and showText glyphs come out in the same content-stream
    // order, so a forward-only cursor with a small look-ahead aligns them.
    function matchPdfTextStyle(str, chars, cursor) {
      var first = null, total = 0, hidden = 0;
      Array.from(str).forEach(function (ch) {
        if (/\s/.test(ch)) return;
        total++;
        var end = Math.min(chars.length, cursor.i + 40);
        for (var k = cursor.i; k < end; k++) {
          if (chars[k].ch === ch) {
            cursor.i = k + 1;
            if (!first) first = chars[k];
            if (chars[k].hidden) hidden++;
            return;
          }
        }
      });
      return { color: first ? first.color : '000000', hidden: total > 0 && hidden === total };
    }

    function getPdfObject(page, objId) {
      var store = /^g_/.test(objId) ? page.commonObjs : page.objs;
      return new Promise(function (resolve) {
        var timer = setTimeout(function () { resolve(null); }, 15000);
        try {
          store.get(objId, function (data) { clearTimeout(timer); resolve(data); });
        } catch (e) { clearTimeout(timer); resolve(null); }
      });
    }

    async function pdfImageToPng(img) {
      if (!img || !img.width || !img.height) return null;
      var canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      var ctx = canvas.getContext('2d');
      if (img.bitmap) {
        ctx.drawImage(img.bitmap, 0, 0);
      } else if (img.data) {
        var out = ctx.createImageData(img.width, img.height);
        var d = out.data, src = img.data, K = pdfjsLib.ImageKind;
        if (img.kind === K.RGBA_32BPP) {
          d.set(src.length > d.length ? src.subarray(0, d.length) : src);
        } else if (img.kind === K.RGB_24BPP) {
          for (var i = 0, j = 0; j < d.length && i + 2 < src.length; i += 3, j += 4) {
            d[j] = src[i]; d[j + 1] = src[i + 1]; d[j + 2] = src[i + 2]; d[j + 3] = 255;
          }
        } else if (img.kind === K.GRAYSCALE_1BPP) {
          var rowBytes = (img.width + 7) >> 3;
          for (var y = 0; y < img.height; y++) {
            for (var x = 0; x < img.width; x++) {
              var v = (src[y * rowBytes + (x >> 3)] & (128 >> (x & 7))) ? 255 : 0;
              var o = (y * img.width + x) * 4;
              d[o] = d[o + 1] = d[o + 2] = v; d[o + 3] = 255;
            }
          }
        } else {
          return null;
        }
        ctx.putImageData(out, 0, 0);
      } else {
        return null;
      }
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    }

    function pdfLineStartsListItem(text) {
      return /^\s*([•●○◦■□▪▫►▸➢✓✔*\-–—-]|\(?[0-9๐-๙]{1,3}[.)]|\(?[a-zA-Zก-ฮ][.)])\s/.test(text);
    }

    function finalizePdfLine(line) {
      line.items.sort(function (a, b) { return a.x - b.x; });
      var weights = {}, best = -1, prev = null;
      line.segs = [];
      line.tabStops = [];
      line.text = '';
      line.maxSize = 0;
      line.right = -Infinity;
      line.items.forEach(function (it) {
        var key = Math.round(it.size * 2);
        weights[key] = (weights[key] || 0) + it.str.length;
        if (weights[key] > best) { best = weights[key]; line.size = it.size; }
        line.maxSize = Math.max(line.maxSize, it.size);
        line.right = Math.max(line.right, it.x + it.w);
        if (prev) {
          var gap = it.x - (prev.x + prev.w);
          var unit = Math.min(prev.size, it.size);
          // Gaps wider than half an em are layout (numbering, bullets, columns), not word spaces.
          if (gap > unit * 0.5) {
            line.segs.push({ tab: true, style: prev });
            line.tabStops.push(it.x);
            line.text += '\t';
          } else if (gap > unit * 0.15 && !/\s$/.test(prev.str) && !/^\s/.test(it.str)) {
            line.segs.push({ text: ' ', style: prev });
            line.text += ' ';
          }
        }
        line.segs.push({ text: it.str, style: it });
        line.text += it.str;
        prev = it;
      });
      line.x = line.items[0].x;
      return line;
    }

    function groupPdfLines(items) {
      var sorted = items.slice().sort(function (a, b) { return a.y - b.y || a.x - b.x; });
      var lines = [];
      sorted.forEach(function (it) {
        var line = lines[lines.length - 1];
        if (line && Math.abs(it.y - line.y) <= Math.max(1.5, Math.min(it.size, line.items[0].size) * 0.45)) line.items.push(it);
        else lines.push({ y: it.y, items: [it] });
      });
      return lines.map(finalizePdfLine);
    }

    function pdfLineContinuesParagraph(para, line, textRight) {
      var last = para.lines[para.lines.length - 1];
      var size = last.size;
      if (last.tabStops.length || line.tabStops.length) return false;
      if (Math.abs(line.size - size) > size * 0.15) return false;
      var pitch = line.y - last.y;
      if (pitch < size * 0.9 || pitch > size * 2) return false;
      if (para.lines.length > 1) {
        var prevPitch = last.y - para.lines[para.lines.length - 2].y;
        if (Math.abs(pitch - prevPitch) > size * 0.25) return false;
        if (Math.abs(line.x - last.x) > size * 0.8) return false;
      } else if (Math.abs(line.x - last.x) > size * 4) {
        return false;
      }
      // A line that stops well short of the column edge ended its paragraph.
      if (last.right < textRight - size * 3) return false;
      // A line led by a symbol-font glyph is a bullet even when its code is a plain letter.
      return !pdfLineStartsListItem(line.text) && !PDF_SYMBOL_FONT_RE.test(line.items[0].font.family || '');
    }

    function groupPdfParagraphs(lines) {
      var textRight = -Infinity;
      lines.forEach(function (l) { textRight = Math.max(textRight, l.right); });
      var paras = [];
      lines.forEach(function (line) {
        var para = paras[paras.length - 1];
        if (para && pdfLineContinuesParagraph(para, line, textRight)) para.lines.push(line);
        else paras.push({ lines: [line] });
      });
      return paras;
    }

    function collectPdfTextItems(page, content, walked, viewport, fontCache) {
      var cursor = { i: 0 };
      var items = [];
      content.items.forEach(function (item) {
        if (!item.str || !item.str.trim()) return;
        var tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        var size = Math.hypot(tx[2], tx[3]);
        var matched = matchPdfTextStyle(item.str, walked.chars, cursor);
        if (!size || matched.hidden) return;
        var str = sanitizeXmlText(item.str);
        if (!str) return;
        items.push({
          str: str, x: tx[4], y: tx[5], w: item.width || 0, size: size,
          font: getPdfFontInfo(page, content.styles, item.fontName, fontCache), color: matched.color
        });
      });
      return items;
    }

    async function readPdfPageLayout(page, fontCache, imageCache, media) {
      var viewport = page.getViewport({ scale: 1 });
      var opList = await page.getOperatorList();
      var content = await page.getTextContent();
      var walked = walkPdfOperators(opList, viewport.transform);
      var items = collectPdfTextItems(page, content, walked, viewport, fontCache);

      var pageArea = viewport.width * viewport.height;
      var images = [];
      for (var i = 0; i < walked.images.length; i++) {
        var im = walked.images[i];
        if (im.box.w < 4 || im.box.h < 4) continue;
        var entry;
        if (im.objId && Object.prototype.hasOwnProperty.call(imageCache, im.objId)) {
          entry = imageCache[im.objId];
        } else {
          var bytes = await pdfImageToPng(im.data || (im.objId ? await getPdfObject(page, im.objId) : null));
          entry = null;
          if (bytes) {
            var n = media.length + 1;
            entry = { rid: 'rIdImg' + n, name: 'image' + n + '.png', bytes: bytes };
            media.push(entry);
          }
          if (im.objId) imageCache[im.objId] = entry;
        }
        if (entry) {
          images.push({
            media: entry, x: im.box.x, y: im.box.y, w: im.box.w, h: im.box.h,
            behind: im.box.w * im.box.h >= pageArea * 0.4
          });
        }
      }

      var lines = groupPdfLines(items);
      return {
        width: viewport.width, height: viewport.height, lines: lines, paras: groupPdfParagraphs(lines),
        images: images, paths: walked.paths
      };
    }

    function detectPdfAlignment(para, area) {
      var lines = para.lines;
      var size = lines[0].size;
      var tol = Math.max(size, 6);
      var centered = lines.every(function (l) {
        return Math.abs((l.x + l.right) / 2 - area.mid) <= tol && l.x - area.left > size * 2;
      });
      if (centered) return 'center';
      var rightAligned = lines.every(function (l) {
        return Math.abs(l.right - area.right) <= tol && l.x > area.mid;
      });
      if (rightAligned) return 'right';
      if (lines.length > 2) {
        var rights = lines.slice(0, -1).map(function (l) { return l.right; });
        if (Math.max.apply(null, rights) - Math.min.apply(null, rights) <= size * 0.4) return 'both';
      }
      return 'left';
    }

    var PDF_SYMBOL_FONT_RE = /^(Wingdings|Webdings|Symbol|Zapf ?Dingbats|Dingbats)/i;
    var PDF_DINGBATS_FONT_RE = /^(Zapf ?Dingbats|Dingbats)/i;
    // pdf.js reports symbol-font bullets as look-alike Unicode, which a text font draws smaller;
    // these map back to the symbol font's own code so w:sym draws the original glyph.
    var PDF_SYMBOL_UNICODE = {
      symbol: { '•': 0xF0B7 },
      wingdings: {
        '▪': 0xF0A7, '➢': 0xF0D8, '➤': 0xF0D8, '✓': 0xF0FC, '✔': 0xF0FC, '●': 0xF06C,
        '◆': 0xF075, '❖': 0xF076, '□': 0xF0A8, '☐': 0xF0A8, '■': 0xF06E, '◼': 0xF06E,
        '➔': 0xF0E8, '✗': 0xF0FB, '★': 0xF0AB, '○': 0xF0A1, '☑': 0xF0FE, '☒': 0xF0FD
      }
    };
    // Zapf Dingbats codes that Unicode placed outside the linear U+2701 + (code - 0x21) run.
    var ZAPF_DINGBATS_EXCEPTIONS = { 0x25: 0x260E, 0x2A: 0x261B, 0x2B: 0x261E, 0x48: 0x2605, 0x6C: 0x25CF, 0x6E: 0x25A0, 0x73: 0x25B2, 0x74: 0x25BC, 0x75: 0x25C6, 0x77: 0x25D7 };

    // Word has no Zapf Dingbats font, so its 8-bit codes become the matching Unicode dingbats.
    function zapfDingbatsToUnicode(text) {
      return Array.from(text).map(function (ch) {
        var code = ch.codePointAt(0);
        if (code < 0x21 || code > 0x7E) return ch;
        return String.fromCodePoint(ZAPF_DINGBATS_EXCEPTIONS[code] || 0x2701 + code - 0x21);
      }).join('');
    }

    // Symbol-font glyphs (bullets, checkboxes) arrive as PUA U+F0xx or raw 8-bit codes;
    // w:sym draws them with the symbol font, which plain text in Arial cannot.
    function pdfRunBodyXml(seg) {
      if (seg.tab) return '<w:tab/>';
      if (seg.br) return '<w:br/>';
      var family = seg.style.font.family || '';
      var text = seg.text;
      var symbolFont = PDF_SYMBOL_FONT_RE.test(family);
      if (PDF_DINGBATS_FONT_RE.test(family)) {
        text = zapfDingbatsToUnicode(text);
        symbolFont = false;
      }
      var out = '', buf = '';
      function flush() {
        if (buf) out += '<w:t xml:space="preserve">' + escapeXml(buf) + '</w:t>';
        buf = '';
      }
      Array.from(text).forEach(function (ch) {
        var code = ch.codePointAt(0);
        var sym = null;
        var lookAlike = symbolFont && PDF_SYMBOL_UNICODE[family.toLowerCase()];
        if (code >= 0xF020 && code <= 0xF0FF) sym = code;
        else if (lookAlike && lookAlike[ch]) sym = lookAlike[ch];
        else if (symbolFont && code > 0x20 && code <= 0xFF) sym = 0xF000 + code;
        if (sym === null) { buf += ch; return; }
        flush();
        var font = symbolFont ? family : (sym === 0xF0B7 ? 'Symbol' : 'Wingdings');
        out += '<w:sym w:font="' + escapeXml(font) + '" w:char="' + sym.toString(16).toUpperCase() + '"/>';
      });
      flush();
      return out;
    }

    // Splits text into spans the speller should skip or check. Skipped: Thai (no reliable
    // word boundaries from a PDF), capitalised words (names, product terms) and tokens with
    // digits/underscores (codes, versions). Lower-case English stays checked for real typos.
    function pdfProofChunks(text) {
      var parts = text.match(/[฀-๿]+|[A-Za-z0-9][A-Za-z0-9_.'’-]*|[^฀-๿A-Za-z0-9]+/g) || [];
      var out = [];
      parts.forEach(function (t) {
        var isWord = /[฀-๿A-Za-z0-9]/.test(t);
        var skip = /[฀-๿]/.test(t) || /^[A-Z]/.test(t) || /[\d_]/.test(t);
        var last = out[out.length - 1];
        // Spaces and punctuation ride along with the previous span to keep runs few.
        if (last && (!isWord || last.skip === skip)) last.text += t;
        else out.push({ text: t, skip: isWord && skip });
      });
      return out;
    }

    function pdfRunXml(seg) {
      var s = seg.style;
      var rPr = '';
      // Symbols carry their own font in w:sym; any real Unicode left in the run needs a normal font.
      if (s.font.family && !PDF_SYMBOL_FONT_RE.test(s.font.family)) {
        var f = escapeXml(s.font.family);
        rPr += '<w:rFonts w:ascii="' + f + '" w:hAnsi="' + f + '" w:eastAsia="' + f + '" w:cs="' + f + '"/>';
      }
      if (s.font.bold) rPr += '<w:b/><w:bCs/>';
      if (s.font.italic) rPr += '<w:i/><w:iCs/>';
      var colorSz = '';
      if (s.color && s.color !== '000000') colorSz += '<w:color w:val="' + s.color + '"/>';
      var hp = Math.max(2, Math.round(s.size * 2));
      colorSz += '<w:sz w:val="' + hp + '"/><w:szCs w:val="' + hp + '"/>';
      if (seg.tab || seg.br) return '<w:r><w:rPr>' + rPr + colorSz + '</w:rPr>' + pdfRunBodyXml(seg) + '</w:r>';
      return pdfProofChunks(seg.text).map(function (chunk) {
        var thai = THAI_CHAR_RE.test(chunk.text);
        return '<w:r><w:rPr>' + rPr + (chunk.skip ? '<w:noProof/>' : '') + colorSz + (thai ? '<w:lang w:bidi="th-TH"/>' : '') + '</w:rPr>' +
          pdfRunBodyXml({ text: chunk.text, style: s }) + '</w:r>';
      }).join('');
    }

    function pdfStyleKey(s) {
      return [s.font.family, s.font.bold, s.font.italic, s.color, Math.round(s.size * 2)].join('|');
    }

    function pdfParagraphRunsXml(para) {
      var segs = [];
      para.lines.forEach(function (line, idx) {
        // Keep the PDF's own line breaks; Word's wrapping never matches them exactly.
        if (idx > 0 && segs.length) segs.push({ br: true, style: segs[segs.length - 1].style });
        segs = segs.concat(line.segs);
      });
      var merged = [];
      segs.forEach(function (seg) {
        var last = merged[merged.length - 1];
        if (last && !last.tab && !seg.tab && !last.br && !seg.br && pdfStyleKey(last.style) === pdfStyleKey(seg.style)) last.text += seg.text;
        else merged.push({ tab: seg.tab, br: seg.br, text: seg.text, style: seg.style });
      });
      return merged.map(pdfRunXml).join('');
    }

    function docxDrawingXml(entry, wPt, hPt, id, anchor) {
      var cx = ptToEmu(wPt), cy = ptToEmu(hPt);
      var docPr = '<wp:docPr id="' + id + '" name="Picture ' + id + '"/>' +
        '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>';
      var graphic = '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:pic><pic:nvPicPr><pic:cNvPr id="' + id + '" name="' + entry.name + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
        '<pic:blipFill><a:blip r:embed="' + entry.rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>';
      if (anchor) {
        return '<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="' + id +
          '" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>' +
          '<wp:positionH relativeFrom="page"><wp:posOffset>' + ptToEmu(anchor.x) + '</wp:posOffset></wp:positionH>' +
          '<wp:positionV relativeFrom="page"><wp:posOffset>' + ptToEmu(anchor.y) + '</wp:posOffset></wp:positionV>' +
          '<wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>' +
          docPr + graphic + '</wp:anchor></w:drawing></w:r>';
      }
      return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
        '<wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent l="0" t="0" r="0" b="0"/>' +
        docPr + graphic + '</wp:inline></w:drawing></w:r>';
    }

    function pdfPageMargins(pages) {
      var ext = { left: Infinity, right: Infinity, top: Infinity, bottom: Infinity };
      pages.forEach(function (pg) {
        pg.lines.forEach(function (l) {
          ext.left = Math.min(ext.left, l.x);
          ext.right = Math.min(ext.right, pg.width - l.right);
          ext.top = Math.min(ext.top, l.y - l.maxSize);
          ext.bottom = Math.min(ext.bottom, pg.height - (l.y + l.maxSize * 0.3));
        });
        pg.images.forEach(function (im) {
          if (im.behind) return;
          ext.left = Math.min(ext.left, im.x);
          ext.right = Math.min(ext.right, pg.width - (im.x + im.w));
          ext.top = Math.min(ext.top, im.y);
          ext.bottom = Math.min(ext.bottom, pg.height - (im.y + im.h));
        });
      });
      function pick(v, hi) { return clampNum(isFinite(v) ? v : hi, 14, hi); }
      // Small bottom margin leaves slack for Word font metrics running longer than the PDF.
      return { left: pick(ext.left, 90), right: pick(ext.right, 90), top: pick(ext.top, 90), bottom: pick(ext.bottom, 36) };
    }

    // Typical baseline pitch / font size ratio, used for single-line paragraphs.
    function pdfPitchRatio(pages) {
      var ratios = [];
      pages.forEach(function (pg) {
        pg.paras.forEach(function (para) {
          for (var i = 1; i < para.lines.length; i++) ratios.push((para.lines[i].y - para.lines[i - 1].y) / para.lines[i].size);
        });
      });
      if (!ratios.length) return 1.2;
      ratios.sort(function (a, b) { return a - b; });
      return clampNum(ratios[Math.floor(ratios.length / 2)], 1.05, 2);
    }

    function pdfSectPrXml(pg, m) {
      var w = clampNum(ptToTwip(pg.width), 1440, 31680), h = clampNum(ptToTwip(pg.height), 1440, 31680);
      return '<w:sectPr><w:pgSz w:w="' + w + '" w:h="' + h + '"' + (w > h ? ' w:orient="landscape"' : '') + '/>' +
        '<w:pgMar w:top="' + ptToTwip(m.top) + '" w:right="' + ptToTwip(m.right) + '" w:bottom="' + ptToTwip(m.bottom) +
        '" w:left="' + ptToTwip(m.left) + '" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>';
    }

    function buildPdfPageBody(pg, m, ratio, isLast, ids) {
      var area = { left: m.left, right: pg.width - m.right };
      area.mid = (area.left + area.right) / 2;

      var paragraphs = [];
      var cursor = m.top;
      pg.paras.forEach(function (para) {
        var lines = para.lines;
        var first = lines[0], last = lines[lines.length - 1];
        var pitch = lines.length > 1 ? (last.y - first.y) / (lines.length - 1) : first.size * ratio;
        lines.forEach(function (l) { pitch = Math.max(pitch, l.maxSize * 1.05); });
        var top = first.y - pitch * 0.8;
        var before = Math.max(0, top - cursor);
        // Track where Word actually ends the paragraph so a clamped overlap is absorbed by later gaps instead of drifting.
        cursor = Math.max(cursor, top) + pitch * lines.length;
        var align = detectPdfAlignment(para, area);
        var pPr = '';
        if (first.tabStops.length) {
          pPr += '<w:tabs>' + first.tabStops.map(function (x) {
            return '<w:tab w:val="left" w:pos="' + Math.max(0, ptToTwip(x - area.left)) + '"/>';
          }).join('') + '</w:tabs>';
        }
        pPr += '<w:spacing w:before="' + ptToTwip(before) + '" w:after="0" w:line="' + ptToTwip(pitch) + '" w:lineRule="exact"/>';
        if (align === 'left' || align === 'both') {
          var bodyX = lines.length > 1 ? lines[1].x : first.x;
          var indent = first.x - bodyX;
          var paraRight = Math.max.apply(null, lines.map(function (l) { return l.right; }));
          // Justified lines stretch to the paragraph's own right edge; left-aligned lines get slack
          // into the margin so a slightly wider substitute font does not add a wrap.
          var rightInd = align === 'both' ? Math.max(0, area.right - paraRight) : -Math.max(0, m.right - 7);
          pPr += '<w:ind w:left="' + Math.max(0, ptToTwip(bodyX - area.left)) + '" w:right="' + ptToTwip(rightInd) + '"' +
            (indent > 0.5 ? ' w:firstLine="' + ptToTwip(indent) + '"' : indent < -0.5 ? ' w:hanging="' + ptToTwip(-indent) + '"' : '') + '/>';
        }
        if (align !== 'left') pPr += '<w:jc w:val="' + align + '"/>';
        paragraphs.push({ pPr: pPr, runs: pdfParagraphRunsXml(para) });
      });

      // Images are page-anchored like the shapes, so borders drawn around them stay aligned.
      var pageArea = pg.width * pg.height;
      var behind = pg.paths.map(function (path) { return pdfShapeXml(path, ++ids.n, pageArea); }).join('') +
        pg.images.map(function (im) {
          return docxDrawingXml(im.media, im.w, im.h, ++ids.n, { x: im.x, y: im.y });
        }).join('');
      if (!paragraphs.length) paragraphs.push({ pPr: '<w:spacing w:before="0" w:after="0"/>', runs: '' });
      paragraphs[0].runs = behind + paragraphs[0].runs;

      var sectPr = pdfSectPrXml(pg, m);
      var xml = paragraphs.map(function (p, idx) {
        var extra = !isLast && idx === paragraphs.length - 1 ? sectPr : '';
        return '<w:p><w:pPr>' + p.pPr + extra + '</w:pPr>' + p.runs + '</w:p>';
      }).join('');
      return { xml: xml, sectPr: sectPr };
    }

    function buildPdfDocx(pages, media) {
      var margins = pdfPageMargins(pages);
      var ratio = pdfPitchRatio(pages);
      var ids = { n: 0 };
      var body = '', finalSectPr = '';
      pages.forEach(function (pg, idx) {
        var out = buildPdfPageBody(pg, margins, ratio, idx === pages.length - 1, ids);
        body += out.xml;
        finalSectPr = out.sectPr;
      });
      return packPdfDocx(body + finalSectPr, media);
    }

    // Vector paths (lines, table borders, boxes) as page-anchored DrawingML
    // shapes behind the flowing text.
    function pdfShapeXml(path, id, pageArea) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      path.cmds.forEach(function (c) {
        c.p.forEach(function (q) {
          minX = Math.min(minX, q[0]); minY = Math.min(minY, q[1]);
          maxX = Math.max(maxX, q[0]); maxY = Math.max(maxY, q[1]);
        });
      });
      if (!isFinite(minX)) return '';
      var w = maxX - minX, h = maxY - minY;
      // Full-page white fills are page backgrounds Word already has.
      if (path.fill === 'FFFFFF' && !path.stroke && w * h >= pageArea * 0.9) return '';
      var cx = Math.max(1, ptToEmu(w)), cy = Math.max(1, ptToEmu(h));
      function p(q) { return '<a:pt x="' + ptToEmu(q[0] - minX) + '" y="' + ptToEmu(q[1] - minY) + '"/>'; }
      var d = path.cmds.map(function (c) {
        if (c.t === 'M') return '<a:moveTo>' + p(c.p[0]) + '</a:moveTo>';
        if (c.t === 'L') return '<a:lnTo>' + p(c.p[0]) + '</a:lnTo>';
        if (c.t === 'C') return '<a:cubicBezTo>' + p(c.p[0]) + p(c.p[1]) + p(c.p[2]) + '</a:cubicBezTo>';
        return '<a:close/>';
      }).join('');
      function clr(hex, alpha) {
        var a = alpha < 1 ? '<a:alpha val="' + Math.round(alpha * 100000) + '"/>' : '';
        return '<a:solidFill><a:srgbClr val="' + hex + '">' + a + '</a:srgbClr></a:solidFill>';
      }
      var fill = path.fill ? clr(path.fill, path.fillAlpha) : '<a:noFill/>';
      var dash = '';
      if (path.dash) {
        var arr = path.dash.length % 2 ? path.dash.concat(path.dash) : path.dash;
        dash = '<a:custDash>';
        for (var di = 0; di < arr.length; di += 2) {
          dash += '<a:ds d="' + Math.max(1, Math.round(arr[di] * 100000)) + '" sp="' + Math.max(1, Math.round(arr[di + 1] * 100000)) + '"/>';
        }
        dash += '</a:custDash>';
      }
      var ln = path.stroke ? '<a:ln w="' + ptToEmu(path.lineWidth) + '">' + clr(path.stroke, path.strokeAlpha) + dash + '</a:ln>' : '<a:ln><a:noFill/></a:ln>';
      return '<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="' + id +
        '" behindDoc="1" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/>' +
        '<wp:positionH relativeFrom="page"><wp:posOffset>' + ptToEmu(minX) + '</wp:posOffset></wp:positionH>' +
        '<wp:positionV relativeFrom="page"><wp:posOffset>' + ptToEmu(minY) + '</wp:posOffset></wp:positionV>' +
        '<wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>' +
        '<wp:docPr id="' + id + '" name="Shape ' + id + '"/><wp:cNvGraphicFramePr/>' +
        '<a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
        '<wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
        '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>' +
        '<a:pathLst><a:path w="' + cx + '" h="' + cy + '"' + (path.fill ? '' : ' fill="none"') + (path.stroke ? '' : ' stroke="0"') + '>' +
        d + '</a:path></a:pathLst></a:custGeom>' + fill + ln +
        '</wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>';
    }


    function packPdfDocx(bodyXml, media) {
      var xmlHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
      var documentXml = xmlHead +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
        ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
        ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"' +
        ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
        ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"' +
        ' xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">' +
        '<w:body>' + bodyXml + '</w:body></w:document>';
      var stylesXml = xmlHead +
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Tahoma"/>' +
        '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:bidi="th-TH"/></w:rPr></w:rPrDefault>' +
        '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>';
      var contentTypesXml = xmlHead +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>';
      var relsXml = xmlHead +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>';
      var docRelsXml = xmlHead +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        media.map(function (e) {
          return '<Relationship Id="' + e.rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + e.name + '"/>';
        }).join('') +
        '</Relationships>';

      var zip = new JSZip();
      zip.file('[Content_Types].xml', contentTypesXml);
      zip.file('_rels/.rels', relsXml);
      zip.file('word/document.xml', documentXml);
      zip.file('word/styles.xml', stylesXml);
      zip.file('word/_rels/document.xml.rels', docRelsXml);
      media.forEach(function (e) { zip.file('word/media/' + e.name, e.bytes); });
      return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: DOCX_MIME });
    }

    async function runPdfToWord(files, onProgress) {
      if (!window.pdfjsLib) throw new Error('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้');
      if (!window.JSZip) throw new Error('ไม่สามารถโหลดไลบรารีสร้างไฟล์ Word ได้ ลองรีเฟรชหน้านี้');
      var file = files[0];
      var buf = await file.arrayBuffer();
      var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      var pages = [], media = [], fontCache = {}, imageCache = {};
      try {
        for (var p = 1; p <= doc.numPages; p++) {
          onProgress(p - 1, doc.numPages);
          var page = await doc.getPage(p);
          pages.push(await readPdfPageLayout(page, fontCache, imageCache, media));
          page.cleanup();
        }
        onProgress(doc.numPages, doc.numPages);
      } finally {
        doc.destroy();
      }
      var blob = await buildPdfDocx(pages, media);
      var baseName = file.name.replace(/\.pdf$/i, '') || 'document';
      return [{ name: baseName + '.docx', blob: blob }];
    }

    // Clusters text items into rows by Y position, then columns by X gaps —
    // an approximation; PDFs with complex table layouts may not line up
    // perfectly, but it's the realistic ceiling without a layout-analysis
    // model running client-side.
    function groupTextIntoGrid(items) {
      var rows = [];
      items.forEach(function (item) {
        var y = Math.round(item.transform[5]);
        var x = item.transform[4];
        var row = null;
        for (var i = 0; i < rows.length; i++) {
          if (Math.abs(rows[i].y - y) <= 3) { row = rows[i]; break; }
        }
        if (!row) { row = { y: y, cells: [] }; rows.push(row); }
        row.cells.push({ x: x, str: item.str });
      });
      rows.sort(function (a, b) { return b.y - a.y; });
      return rows.map(function (row) {
        row.cells.sort(function (a, b) { return a.x - b.x; });
        var cols = [];
        var lastX = null;
        var buffer = '';
        row.cells.forEach(function (cell) {
          if (lastX !== null && cell.x - lastX > 10) { cols.push(buffer.trim()); buffer = ''; }
          buffer += cell.str;
          lastX = cell.x + cell.str.length * 5;
        });
        if (buffer.trim()) cols.push(buffer.trim());
        return cols;
      });
    }

    async function runPdfToExcel(files) {
      if (!window.pdfjsLib) throw new Error('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้');
      if (!window.XLSX) throw new Error('ไม่สามารถโหลดไลบรารีสร้างไฟล์ Excel ได้ ลองรีเฟรชหน้านี้');
      var file = files[0];
      var buf = await file.arrayBuffer();
      var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      var wb = XLSX.utils.book_new();
      for (var p = 1; p <= doc.numPages; p++) {
        var page = await doc.getPage(p);
        var content = await page.getTextContent();
        var ws = XLSX.utils.aoa_to_sheet(groupTextIntoGrid(content.items));
        XLSX.utils.book_append_sheet(wb, ws, 'Page' + p);
      }
      var out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
      var baseName = file.name.replace(/\.pdf$/i, '') || 'document';
      return [{ name: baseName + '.xlsx', blob: new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) }];
    }

    // Text-only reader for Markdown: skips image extraction, keeps the
    // operator walk so hidden (OCR) text and font weights are still known.
    async function readPdfPageText(page, fontCache) {
      var viewport = page.getViewport({ scale: 1 });
      var opList = await page.getOperatorList();
      var content = await page.getTextContent();
      var walked = walkPdfOperators(opList, viewport.transform);
      var lines = groupPdfLines(collectPdfTextItems(page, content, walked, viewport, fontCache));
      return groupPdfParagraphs(lines);
    }

    function escapeMarkdown(s) {
      return s.replace(/([\\`*_\[\]<>])/g, '\\$1').replace(/^(\s*)([#>+=])/, '$1\\$2');
    }

    // Thai has no word spaces, so wrapped Thai lines are glued back without one.
    function joinPdfLineTexts(texts) {
      return texts.reduce(function (acc, t) {
        if (!acc) return t;
        if (/[\u0E00-\u0E7F]$/.test(acc) && /^[\u0E00-\u0E7F]/.test(t)) return acc + t;
        if (/[a-z]-$/.test(acc) && /^[a-z]/.test(t)) return acc.slice(0, -1) + t;
        return acc + ' ' + t;
      }, '');
    }

    function pdfParaToMarkdown(para, bodySize) {
      var texts = para.lines.map(function (l) { return l.text.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim(); });
      var text = joinPdfLineTexts(texts.filter(Boolean));
      if (!text) return '';
      var size = para.lines[0].size;
      var ratio = size / bodySize;
      if (ratio >= 1.15 && para.lines.length <= 3 && text.length <= 200) {
        var level = ratio >= 1.8 ? 1 : ratio >= 1.4 ? 2 : 3;
        return new Array(level + 1).join('#') + ' ' + escapeMarkdown(text);
      }
      var bullet = text.match(/^([•●○◦■□▪▫►▸➢✓✔*\-–—-])\s+(.*)$/);
      if (bullet) return '- ' + escapeMarkdown(bullet[2]);
      var numbered = text.match(/^\(?(\d{1,3})[.)]\s+(.*)$/);
      if (numbered) return numbered[1] + '. ' + escapeMarkdown(numbered[2]);
      var body = escapeMarkdown(text);
      var allBold = para.lines.every(function (l) { return l.items.every(function (it) { return it.font.bold; }); });
      return allBold ? '**' + body + '**' : body;
    }

    function pdfTableRowCells(para) {
      return para.lines[0].text.split(/\t+/).map(function (c) {
        return escapeMarkdown(c.trim()).replace(/\|/g, '\\|');
      });
    }

    // Consecutive single-line paragraphs split by layout gaps into the same
    // number of cells are treated as a table; everything else is prose.
    function pdfParasToMarkdown(paras, bodySize) {
      var blocks = [];
      var i = 0;
      while (i < paras.length) {
        var p = paras[i];
        var cols = p.lines.length === 1 ? p.lines[0].tabStops.length + 1 : 0;
        var j = i;
        if (cols >= 2) {
          while (j + 1 < paras.length && paras[j + 1].lines.length === 1 && paras[j + 1].lines[0].tabStops.length + 1 === cols) j++;
        }
        if (j > i) {
          var rows = paras.slice(i, j + 1).map(pdfTableRowCells);
          var lines = ['| ' + rows[0].join(' | ') + ' |', '| ' + rows[0].map(function () { return '---'; }).join(' | ') + ' |'];
          for (var r = 1; r < rows.length; r++) lines.push('| ' + rows[r].join(' | ') + ' |');
          blocks.push(lines.join('\n'));
          i = j + 1;
          continue;
        }
        var md = pdfParaToMarkdown(p, bodySize);
        if (md) blocks.push(md);
        i++;
      }
      // Adjacent list items render as one list instead of separate paragraphs.
      var LIST_RE = /^(- |\d+\. )/;
      return blocks.map(function (b, idx) {
        if (idx === 0) return b;
        return (LIST_RE.test(b) && LIST_RE.test(blocks[idx - 1]) ? '\n' : '\n\n') + b;
      }).join('');
    }

    async function runPdfToMarkdown(files, onProgress) {
      if (!window.pdfjsLib) throw new Error('ไม่สามารถโหลดไลบรารีอ่าน PDF ได้ ลองรีเฟรชหน้านี้');
      var out = [];
      for (var f = 0; f < files.length; f++) {
        onProgress(f, files.length);
        var file = files[f];
        var buf = await file.arrayBuffer();
        var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
        var paras = [], fontCache = {};
        try {
          for (var p = 1; p <= doc.numPages; p++) {
            var page = await doc.getPage(p);
            paras = paras.concat(await readPdfPageText(page, fontCache));
            page.cleanup();
          }
        } finally {
          doc.destroy();
        }
        // Body size = the font size carrying the most characters.
        var weights = {}, best = -1, bodySize = 12;
        paras.forEach(function (para) {
          para.lines.forEach(function (l) {
            var key = Math.round(l.size * 2);
            weights[key] = (weights[key] || 0) + l.text.length;
            if (weights[key] > best) { best = weights[key]; bodySize = l.size; }
          });
        });
        var md = pdfParasToMarkdown(paras, bodySize) + '\n';
        var baseName = file.name.replace(/\.pdf$/i, '') || 'document';
        out.push({ name: baseName + '.md', blob: new Blob([md], { type: 'text/markdown' }) });
      }
      onProgress(files.length, files.length);
      return out;
    }

    var PAIRS = {
      'excel|pdf': {
        accept: '.xlsx,.xls,.csv', multiple: true, icon: 'bi-filetype-xlsx',
        title: 'ลากไฟล์ Excel/CSV มาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.xlsx, .xls, .csv)',
        note: 'แปลงทุกชีตในไฟล์เป็นตารางบน PDF (แต่ละไฟล์ = 1 PDF)',
        runLabel: 'แปลงเป็น PDF', zipBaseName: 'excel-to-pdf',
        validate: validateExcelFile, run: runExcelToPdf
      },
      'excel|markdown': {
        accept: '.xlsx,.xls,.csv', multiple: true, icon: 'bi-filetype-xlsx',
        title: 'ลากไฟล์ Excel/CSV มาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.xlsx, .xls, .csv)',
        note: 'แปลงทุกชีตในไฟล์เป็นตาราง Markdown (แต่ละไฟล์ = 1 .md)',
        runLabel: 'แปลงเป็น Markdown', zipBaseName: 'excel-to-markdown',
        validate: validateExcelFile, run: runExcelToMarkdown
      },
      'excel|text': {
        accept: '.xlsx,.xls,.csv', multiple: true, icon: 'bi-filetype-xlsx',
        title: 'ลากไฟล์ Excel/CSV มาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.xlsx, .xls, .csv)',
        note: 'แปลงทุกชีตในไฟล์เป็นข้อความคั่นด้วย Tab (แต่ละไฟล์ = 1 .txt)',
        runLabel: 'แปลงเป็นข้อความ', zipBaseName: 'excel-to-text',
        validate: validateExcelFile, run: runExcelToText
      },
      'excel|csv': {
        accept: '.xlsx,.xls,.csv', multiple: true, icon: 'bi-filetype-xlsx',
        title: 'ลากไฟล์ Excel/CSV มาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.xlsx, .xls, .csv)',
        note: 'แปลงแต่ละชีตเป็นไฟล์ .csv แยกกัน (ถ้าไฟล์มีหลายชีต)',
        runLabel: 'แปลงเป็น CSV', zipBaseName: 'excel-to-csv',
        validate: validateExcelFile, run: runExcelToCsv
      },
      'powerpoint|pdf': { disabled: true },
      'image|pdf': {
        accept: IMAGE_ACCEPT, multiple: true, thumb: true, reorderable: true, icon: 'bi-filetype-jpg',
        title: 'ลากรูปภาพมาวางที่นี่', hint: 'เลือกได้หลายไฟล์',
        note: '', runLabel: 'รวมเป็น PDF', zipBaseName: 'images',
        validate: validateImageFile, run: runImageToPdf
      },
      'image|jpg': {
        accept: IMAGE_ACCEPT, multiple: true, thumb: true, icon: 'bi-filetype-jpg',
        title: 'ลากรูปภาพมาวางที่นี่', hint: 'เลือกได้หลายไฟล์',
        note: 'พื้นหลังโปร่งใส (PNG/WebP) จะถูกเติมสีขาว เพราะ JPG ไม่รองรับความโปร่งใส · GIF เคลื่อนไหวจะแปลงเฉพาะเฟรมแรก',
        runLabel: 'แปลงเป็น JPG', zipBaseName: 'converted-jpg',
        validate: validateImageFile, run: makeImageConvertRunner('jpg')
      },
      'image|png': {
        accept: IMAGE_ACCEPT, multiple: true, thumb: true, icon: 'bi-filetype-png',
        title: 'ลากรูปภาพมาวางที่นี่', hint: 'เลือกได้หลายไฟล์',
        note: 'GIF เคลื่อนไหวจะแปลงเฉพาะเฟรมแรก',
        runLabel: 'แปลงเป็น PNG', zipBaseName: 'converted-png',
        validate: validateImageFile, run: makeImageConvertRunner('png')
      },
      'image|webp': {
        accept: IMAGE_ACCEPT, multiple: true, thumb: true, icon: 'bi-file-earmark-image',
        title: 'ลากรูปภาพมาวางที่นี่', hint: 'เลือกได้หลายไฟล์',
        note: 'GIF เคลื่อนไหวจะแปลงเฉพาะเฟรมแรก',
        runLabel: 'แปลงเป็น WebP', zipBaseName: 'converted-webp',
        validate: validateImageFile, run: makeImageConvertRunner('webp')
      },
      'html|pdf': {
        accept: '.html,.htm,text/html', multiple: false, icon: 'bi-filetype-html',
        title: 'ลากไฟล์ HTML มาวางที่นี่', hint: '',
        note: 'รูปภาพ/สไตล์ที่อ้างอิงจากไฟล์ภายนอกจะไม่ถูกโหลด เพราะไม่มีการเชื่อมต่อเซิร์ฟเวอร์',
        runLabel: 'แปลงเป็น PDF', zipBaseName: 'html-to-pdf',
        validate: function (file) { return /\.html?$/i.test(file.name) ? null : 'รองรับเฉพาะไฟล์ .html/.htm เท่านั้น'; },
        run: runHtmlToPdf
      },
      'text|pdf': {
        accept: '.txt,text/plain', multiple: true, icon: 'bi-filetype-txt',
        title: 'ลากไฟล์ข้อความมาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.txt)',
        note: '', runLabel: 'แปลงเป็น PDF', zipBaseName: 'text-to-pdf',
        validate: function (file) { return /\.txt$/i.test(file.name) ? null : 'รองรับเฉพาะไฟล์ .txt เท่านั้น'; },
        run: runTextToPdf
      },
      'pdf|word': {
        accept: '.pdf,application/pdf', multiple: false, icon: 'bi-file-earmark-pdf',
        title: 'ลากไฟล์ PDF มาวางที่นี่', hint: '',
        note: 'ข้อความเป็นย่อหน้าปกติพิมพ์ต่อได้เหมือน Word คงฟอนต์ ขนาด สี ระยะบรรทัด การจัดแนว และรูปภาพ พร้อมวาดเส้น ตาราง กรอบ และพื้นสีตามตำแหน่งเดิม — ถ้าเครื่องไม่มีฟอนต์ของ PDF หรือ Word ตัดบรรทัดต่างจากต้นฉบับ ข้อความอาจเลื่อนจากเส้นตารางเล็กน้อย',
        runLabel: 'แปลงเป็น Word', zipBaseName: 'pdf-to-word',
        validate: validatePdfFile, run: runPdfToWord
      },
      'pdf|excel': {
        accept: '.pdf,application/pdf', multiple: false, icon: 'bi-file-earmark-pdf',
        title: 'ลากไฟล์ PDF มาวางที่นี่', hint: '',
        note: 'จัดข้อความเป็นแถว/คอลัมน์ตามตำแหน่งบนหน้า PDF — อาจไม่ตรงกับตารางเป๊ะ 100% สำหรับ PDF ที่มีเลย์เอาต์ซับซ้อน',
        runLabel: 'แปลงเป็น Excel', zipBaseName: 'pdf-to-excel',
        validate: validatePdfFile, run: runPdfToExcel
      },
      'pdf|markdown': {
        accept: '.pdf,application/pdf', multiple: true, icon: 'bi-file-earmark-pdf',
        title: 'ลากไฟล์ PDF มาวางที่นี่', hint: 'เลือกได้หลายไฟล์ (.pdf)',
        note: 'ดึงข้อความเป็น Markdown — แยกหัวข้อตามขนาดฟอนต์ รายการ (bullet/ตัวเลข) ตัวหนา และตารางอย่างง่าย ไม่รวมรูปภาพ · PDF ที่เป็นภาพสแกนล้วนจะไม่มีข้อความให้ดึง',
        runLabel: 'แปลงเป็น Markdown', zipBaseName: 'pdf-to-markdown',
        validate: validatePdfFile, run: runPdfToMarkdown
      },
      'pdf|powerpoint': { disabled: true },
      'pdf|image': { alias: true }
    };

    function currentPairKey() { return $fromSelect.val() + '|' + $toSelect.val(); }
    function setStageStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setStageBusy(busy) {
      $btnRun.prop('disabled', busy || items.length === 0);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $progress.toggleClass('hidden', !busy);
      if (!busy) $progress.find('.progress-fill').css('width', '0%');
    }
    function updateStageProgress(done, total) {
      $progress.find('.progress-fill').css('width', Math.round((done / total) * 100) + '%');
      setStageStatus('กำลังแปลงไฟล์ ' + done + '/' + total + '…', 'neutral');
    }
    function updateRunButton() { $btnRun.prop('disabled', items.length === 0); }

    function moveItem(idx, dir, cfg) {
      var target = idx + dir;
      if (target < 0 || target >= items.length) return;
      var tmp = items[idx]; items[idx] = items[target]; items[target] = tmp;
      renderFileList(cfg);
    }

    function renderFileList(cfg) {
      $fileList.empty();
      items.forEach(function (item, idx) {
        var $row = $('<div>').addClass('flex items-center gap-2.5 bg-surface border border-line rounded-xl px-3 py-2.5 shadow-sm');
        if (cfg.thumb && item.url) {
          $row.append($('<img>').attr('src', item.url).addClass('h-9 w-9 flex-none rounded-lg object-cover border border-line'));
        } else {
          $row.append($('<span>').addClass('flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-accentsoft text-accent')
            .append($('<i>').addClass('bi ' + (cfg.icon || 'bi-file-earmark') + ' text-base leading-none')));
        }
        $row.append($('<div>').addClass('flex-1 min-w-0').append(
          $('<div>').addClass('font-semibold text-[13px] truncate').text(item.file.name),
          $('<div>').addClass('text-[11.5px] text-inksoft').text(formatSize(item.file.size))
        ));
        var $actions = $('<div>').addClass('flex items-center gap-1 flex-none');
        if (cfg.reorderable) {
          $actions.append(
            $('<button>').attr('type', 'button').addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-ink hover:bg-surface2 disabled:opacity-30 disabled:pointer-events-none')
              .prop('disabled', idx === 0).append($('<i>').addClass('bi bi-chevron-up text-sm leading-none'))
              .on('click', function () { moveItem(idx, -1, cfg); }),
            $('<button>').attr('type', 'button').addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-ink hover:bg-surface2 disabled:opacity-30 disabled:pointer-events-none')
              .prop('disabled', idx === items.length - 1).append($('<i>').addClass('bi bi-chevron-down text-sm leading-none'))
              .on('click', function () { moveItem(idx, 1, cfg); })
          );
        }
        $actions.append($('<button>').attr('type', 'button').addClass('flex h-7 w-7 items-center justify-center rounded-lg text-inksoft hover:text-bad hover:bg-badsoft')
          .append($('<i>').addClass('bi bi-x-lg text-sm leading-none'))
          .on('click', function () {
            if (item.url) URL.revokeObjectURL(item.url);
            items.splice(idx, 1);
            renderFileList(cfg);
          }));
        $row.append($actions);
        $fileList.append($row);
      });
      updateRunButton();
    }

    function addFiles(fileList, cfg) {
      $uploadError.text('');
      var incoming = Array.prototype.slice.call(fileList);
      if (!cfg.multiple) { incoming = incoming.slice(0, 1); items = []; }
      for (var i = 0; i < incoming.length; i++) {
        var file = incoming[i];
        var err = cfg.validate ? cfg.validate(file) : null;
        if (err) { $uploadError.text(err); continue; }
        items.push({ file: file, url: cfg.thumb ? URL.createObjectURL(file) : null });
      }
      renderFileList(cfg);
    }

    function resetStageFiles() {
      items.forEach(function (it) { if (it.url) URL.revokeObjectURL(it.url); });
      items = [];
      $fileList.empty();
      $uploadError.text('');
      setStageStatus('', 'neutral');
      updateRunButton();
    }

    function updatePairUI() {
      resetStageFiles();
      var key = currentPairKey();
      var cfg = PAIRS[key];
      $stage.attr('hidden', true);
      $stageDisabled.attr('hidden', true);
      $stageAlias.attr('hidden', true);
      if (!cfg) return;
      if (cfg.disabled) { $stageDisabled.removeAttr('hidden'); return; }
      if (cfg.alias) { $stageAlias.removeAttr('hidden'); return; }
      $dropzoneTitle.text(cfg.title);
      $dropzoneHint.html('หรือ <span class="text-accentdeep font-semibold underline underline-offset-2">เลือกไฟล์จากเครื่อง</span>' + (cfg.hint ? ' — ' + cfg.hint : ''));
      $fileInput.attr('accept', cfg.accept);
      if (cfg.multiple) $fileInput.attr('multiple', 'multiple'); else $fileInput.removeAttr('multiple');
      $runLabel.text(cfg.runLabel || 'แปลงไฟล์');
      $stage.removeAttr('hidden');
    }

    function populateToOptions() {
      var from = $fromSelect.val();
      var opts = TO_OPTIONS[from] || [];
      var prevTo = $toSelect.val();
      $toSelect.empty();
      opts.forEach(function (o) { $toSelect.append($('<option>').val(o.value).text(o.label)); });
      var stillValid = opts.some(function (o) { return o.value === prevTo; });
      if (stillValid) $toSelect.val(prevTo);
      updatePairUI();
    }

    $fromSelect.on('change', populateToOptions);
    $toSelect.on('change', updatePairUI);

    $('#btn-convert-alias-pdf-image').on('click', function () {
      $viewConvertFiles.attr('hidden', true);
      openView($viewPdf);
    });

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var cfg = PAIRS[currentPairKey()];
      if (!cfg || cfg.disabled || cfg.alias) return;
      var dt = e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files.length) addFiles(dt.files, cfg);
    });
    $fileInput.on('change', function () {
      var cfg = PAIRS[currentPairKey()];
      if (cfg && $fileInput[0].files.length) addFiles($fileInput[0].files, cfg);
      $fileInput.val('');
    });

    $btnRun.on('click', async function () {
      var cfg = PAIRS[currentPairKey()];
      if (!cfg || !items.length) return;
      setStageBusy(true);
      setStageStatus('', 'neutral');
      try {
        var outFiles = await cfg.run(items.map(function (it) { return it.file; }), updateStageProgress);
        if (!outFiles || !outFiles.length) throw new Error('ไม่มีไฟล์ผลลัพธ์');
        var res = await deliverFiles(outFiles, cfg.zipBaseName || 'converted');
        setStageStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStageStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setStageBusy(false);
      }
    });

    populateToOptions();

    return {
      reset: function () {
        $fromSelect.val('pdf');
        populateToOptions();
      }
    };
  }

  // ---------- Text generator ----------
  // Wires up the "สร้างข้อความ" view once its markup (views/text-gen.html)
  // has been fetched and mounted. Two independent sub-tools: generate a
  // string of an exact character count (Lorem Ipsum / random / repeated
  // pattern), and a live character/word/line counter for pasted text.
  var LOREM_IPSUM_BASE = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. ';

  // Thai filler is assembled from word banks instead of repeating one fixed
  // paragraph, so long output keeps varying instead of looping every ~400 chars.
  var TH_FILLER_BANK = {
    conn: ['', '', 'นอกจากนี้ ', 'ในขณะเดียวกัน ', 'อย่างไรก็ตาม ', 'ด้วยเหตุนี้ ', 'ที่สำคัญคือ ', 'โดยทั่วไปแล้ว ', 'ในทางปฏิบัติ '],
    person: ['ทีมออกแบบ', 'นักพัฒนา', 'ผู้ใช้งาน', 'บรรณาธิการ', 'นักเขียน', 'ทีมการตลาด', 'ผู้ดูแลระบบ', 'นักวิจัย', 'ลูกค้า', 'ช่างภาพ', 'ผู้จัดการโครงการ', 'ที่ปรึกษาภายนอก'],
    verb: ['ทดสอบ', 'ปรับปรุง', 'ออกแบบ', 'ตรวจสอบ', 'จัดวาง', 'รวบรวม', 'วิเคราะห์', 'เผยแพร่', 'แก้ไข', 'จัดเก็บ', 'นำเสนอ', 'เปรียบเทียบ', 'สรุป'],
    noun: ['เนื้อหา', 'ตัวอักษร', 'หน้าเอกสาร', 'รูปแบบฟอนต์', 'ระยะห่างระหว่างบรรทัด', 'โครงสร้างข้อมูล', 'ภาพประกอบ', 'ตารางสรุป', 'แบบร่างหน้าแรก', 'ชุดสีหลัก', 'ไฟล์ตัวอย่าง', 'รายงานฉบับย่อ'],
    adj: ['ชัดเจน', 'เรียบง่าย', 'สมดุล', 'ครบถ้วน', 'รวดเร็ว', 'ประณีต', 'อ่านง่าย', 'เป็นระเบียบ', 'ยืดหยุ่น', 'น่าเชื่อถือ'],
    place: ['หน้าจอคอมพิวเตอร์', 'เอกสารฉบับพิมพ์', 'เว็บไซต์ของบริษัท', 'แอปพลิเคชันบนมือถือ', 'สไลด์นำเสนอ', 'ระบบจัดการเนื้อหา', 'คลังไฟล์ส่วนกลาง'],
    time: ['ต้นสัปดาห์', 'ช่วงเช้า', 'ปลายเดือน', 'วันหยุดที่ผ่านมา', 'ก่อนกำหนดส่งงาน', 'หลังการประชุม', 'ระหว่างการทดสอบ'],
    topic: ['งานออกแบบ', 'การสื่อสาร', 'ประสบการณ์ของผู้ใช้', 'ภาพรวมของโครงการ', 'คุณภาพของงาน', 'ขั้นตอนการทำงาน']
  };
  var TH_FILLER_SENTENCES = [
    '{conn}{person}{verb}{noun}ให้{adj}ยิ่งขึ้น',
    '{conn}เมื่อ{time} {person}ได้{verb}{noun}บน{place}อีกครั้ง',
    '{conn}{noun}ที่{adj}ช่วยให้{topic}ดำเนินไปได้อย่างราบรื่น',
    '{conn}การ{verb}{noun}อย่างสม่ำเสมอทำให้{topic}มีความ{adj}มากขึ้น',
    '{conn}{person}จึงเลือก{verb}{noun}ก่อนนำไปใช้จริงบน{place}',
    '{conn}ผลลัพธ์ที่ได้แสดงให้เห็นว่า{noun}มีความ{adj}เพียงพอต่อ{topic}',
    '{conn}หาก{noun}ยังไม่{adj} {person}ก็จะ{verb}ใหม่จนกว่าจะพอใจ',
    '{conn}{person}บันทึกสิ่งที่พบระหว่าง{verb}{noun}ไว้ใน{place}',
    '{conn}ข้อความชุดนี้ใช้แทน{noun}จริงเพื่อดู{topic}ก่อนเริ่มงานจริง'
  ];

  // Short-story flavour: same engine, a narrative word bank.
  var TH_STORY_BANK = {
    when: ['เช้าวันหนึ่ง', 'ในคืนที่ฝนตกหนัก', 'ช่วงปลายฤดูร้อน', 'ก่อนตะวันตกดิน', 'ในวันที่ลมแรงผิดปกติ', 'หลังงานวัดเลิกไปไม่นาน'],
    who: ['เด็กหญิงตัวเล็ก', 'ชายชราเจ้าของร้านหนังสือ', 'นักเดินทางจากเมืองไกล', 'แมวจรสีส้ม', 'คนทำขนมปังประจำหมู่บ้าน', 'นักเรียนชั้นมัธยม', 'ช่างซ่อมนาฬิกา', 'หญิงสาวผู้ชอบวาดรูป'],
    where: ['ริมแม่น้ำสายเล็ก', 'ในตลาดเช้าวันอาทิตย์', 'บนเนินเขาหลังหมู่บ้าน', 'ที่สถานีรถไฟเก่า', 'ในสวนหลังบ้าน', 'กลางป่าสนฤดูหนาว', 'บนดาดฟ้าของตึกเก่า'],
    what: ['กล่องไม้ใบเล็กที่ไม่มีใครเปิดมานาน', 'จดหมายที่ไม่ได้ระบุชื่อผู้ส่ง', 'กุญแจสนิมเขรอะ', 'สมุดบันทึกเล่มบาง', 'ภาพถ่ายขาวดำ', 'เมล็ดพันธุ์ที่ไม่มีใครรู้จัก'],
    act: ['ค่อยๆ เปิดดูอย่างระมัดระวัง', 'เก็บเอาไว้โดยไม่บอกใคร', 'นำไปให้เพื่อนบ้านดู', 'นั่งมองมันอยู่นาน', 'ตัดสินใจออกตามหาเจ้าของ'],
    end: ['และเรื่องราวก็เริ่มต้นขึ้นจากตรงนั้น', 'จนทั้งหมู่บ้านพูดถึงกันอยู่หลายวัน', 'ก่อนจะรู้ว่ามันเปลี่ยนบางอย่างไปตลอดกาล', 'แม้ในตอนนั้นจะยังไม่มีใครเข้าใจ']
  };
  var TH_STORY_SENTENCES = [
    '{when} {who}พบ{what}{where}',
    '{who}จึง{act} {end}',
    '{where}ในเวลานั้นเงียบกว่าที่เคย {who}ยังคงคิดถึง{what}อยู่เสมอ',
    '{when}มีคนเล่ากันว่า{what}เคยเป็นของ{who}มาก่อน',
    '{who}เก็บ{what}ไว้{where}นานหลายปี {end}',
    'ไม่มีใครรู้ว่า{who}นำ{what}มาจากไหน รู้เพียงว่ามันปรากฏขึ้น{where}{when}'
  ];

  function pickFrom(list) { return list[Math.floor(Math.random() * list.length)]; }
  function renderThaiTemplate(tpl, bank) {
    return tpl.replace(/\{(\w+)\}/g, function (m, key) {
      return bank[key] ? pickFrom(bank[key]) : m;
    });
  }
  // Sentences are joined with spaces and broken into paragraphs every few
  // sentences; the result is trimmed so the length still matches exactly.
  function buildThaiText(bank, templates, length) {
    var out = '';
    var inParagraph = 0;
    var perParagraph = 4 + Math.floor(Math.random() * 3);
    while (out.length < length) {
      out += renderThaiTemplate(pickFrom(templates), bank);
      inParagraph++;
      if (inParagraph >= perParagraph) {
        out += '\n\n';
        inParagraph = 0;
        perParagraph = 4 + Math.floor(Math.random() * 3);
      } else {
        out += ' ';
      }
    }
    return out.slice(0, length);
  }

  function repeatToLength(base, length) {
    if (!base) return '';
    var out = '';
    while (out.length < length) out += base;
    return out.slice(0, length);
  }
  function randomStringOfLength(length, pool) {
    var chars = new Array(length);
    for (var i = 0; i < length; i++) chars[i] = pool.charAt(Math.floor(Math.random() * pool.length));
    return chars.join('');
  }

  var THAI_CONSONANTS = 'กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ';
  var THAI_SPACING_VOWELS = 'ะาเแโใไ';
  var THAI_ABOVE_BELOW_VOWELS = 'ัิีึืุู';
  var THAI_TONE_MARKS = '่้๊๋';

  // Combining marks are attached only right after a consonant (vowel then tone) so clusters render validly; length stays exact.
  function randomThaiAwareString(length, pool) {
    var out = [];
    var remaining = length;
    while (remaining > 0) {
      var ch = pool.charAt(Math.floor(Math.random() * pool.length));
      out.push(ch);
      remaining--;
      if (THAI_CONSONANTS.indexOf(ch) === -1) continue;
      if (remaining > 0 && Math.random() < 0.3) {
        out.push(THAI_ABOVE_BELOW_VOWELS.charAt(Math.floor(Math.random() * THAI_ABOVE_BELOW_VOWELS.length)));
        remaining--;
      }
      if (remaining > 0 && Math.random() < 0.25) {
        out.push(THAI_TONE_MARKS.charAt(Math.floor(Math.random() * THAI_TONE_MARKS.length)));
        remaining--;
      }
    }
    return out.join('');
  }

  function initTextGenView() {
    var $length = $('#textgen-length');
    var $mode = $('#textgen-mode');
    var $randomOptions = $('#textgen-random-options');
    var $repeatOptions = $('#textgen-repeat-options');
    var $optUpper = $('#textgen-opt-upper');
    var $optLower = $('#textgen-opt-lower');
    var $optDigits = $('#textgen-opt-digits');
    var $optThai = $('#textgen-opt-thai');
    var $optSymbols = $('#textgen-opt-symbols');
    var $repeatPattern = $('#textgen-repeat-pattern');
    var $btnGenerate = $('#btn-textgen-generate');
    var $output = $('#textgen-output');
    var $outputCount = $('#textgen-output-count');
    var $btnCopy = $('#btn-textgen-copy');
    var $btnDownload = $('#btn-textgen-download');
    var $btnSendToCounter = $('#btn-textgen-send-to-counter');
    var $statusEl = $('#textgen-status');

    var $tabs = $('#textgen-tabs [data-tab]');
    var $paneGen = $('#textgen-pane-gen');
    var $paneCount = $('#textgen-pane-count');

    var $countInput = $('#textcount-input');
    var $countChars = $('#textcount-chars');
    var $countCharsNoSpace = $('#textcount-chars-no-space');
    var $countWords = $('#textcount-words');
    var $countLines = $('#textcount-lines');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }

    function updateOutputCount() {
      $outputCount.text('ผลลัพธ์: ' + $output.val().length.toLocaleString() + ' ตัวอักษร');
    }

    // Panels stay mounted (hidden) so switching tabs never loses typed text.
    function setTab(tab) {
      $tabs.each(function () {
        var on = $(this).data('tab') === tab;
        $(this).attr('aria-selected', on ? 'true' : 'false')
          .toggleClass('bg-accent text-accentink shadow-md', on)
          .toggleClass('bg-transparent text-inksoft hover:text-ink hover:bg-surface', !on);
      });
      $paneGen.attr('hidden', tab !== 'gen' ? true : null);
      $paneCount.attr('hidden', tab !== 'count' ? true : null);
    }
    $tabs.on('click', function () { setTab($(this).data('tab')); });

    $mode.on('change', function () {
      var mode = $mode.val();
      $randomOptions.attr('hidden', mode !== 'random');
      $repeatOptions.attr('hidden', mode !== 'repeat');
    });

    $btnGenerate.on('click', function () {
      // Empty falls back to the placeholder value shown in the field.
      var length = Math.max(1, Math.min(1000000, parseInt($length.val(), 10) || 150));
      var mode = $mode.val();
      var text;
      if (mode === 'lorem') {
        text = repeatToLength(LOREM_IPSUM_BASE, length);
      } else if (mode === 'lorem-th') {
        text = buildThaiText(TH_FILLER_BANK, TH_FILLER_SENTENCES, length);
      } else if (mode === 'story-th') {
        text = buildThaiText(TH_STORY_BANK, TH_STORY_SENTENCES, length);
      } else if (mode === 'repeat') {
        var pattern = $repeatPattern.val();
        if (!pattern) { setStatus('กรุณาระบุข้อความที่ต้องการทำซ้ำ', 'bad'); return; }
        text = repeatToLength(pattern, length);
      } else if (mode === 'thai') {
        text = randomThaiAwareString(length, THAI_CONSONANTS + THAI_SPACING_VOWELS);
      } else {
        var pool = '';
        if ($optUpper.prop('checked')) pool += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        if ($optLower.prop('checked')) pool += 'abcdefghijklmnopqrstuvwxyz';
        if ($optDigits.prop('checked')) pool += '0123456789';
        var useThai = $optThai.prop('checked');
        if (useThai) pool += THAI_CONSONANTS + THAI_SPACING_VOWELS;
        if ($optSymbols.prop('checked')) pool += '!@#$%^&*()-_=+[]{};:,.<>?';
        if (!pool) pool = 'abcdefghijklmnopqrstuvwxyz';
        text = useThai ? randomThaiAwareString(length, pool) : randomStringOfLength(length, pool);
      }
      $output.val(text);
      updateOutputCount();
      setStatus('', 'neutral');
    });

    $btnCopy.on('click', async function () {
      var text = $output.val();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอกแล้ว', 'good');
      } catch (err) {
        $output.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C', 'bad');
      }
    });

    $btnDownload.on('click', async function () {
      var text = $output.val();
      if (!text) return;
      try {
        var baseName = 'generated-text-' + fileTimestamp(new Date());
        var res = await deliverFiles([{ name: baseName + '.txt', blob: new Blob([text], { type: 'text/plain' }) }], baseName);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    });

    $btnSendToCounter.on('click', function () {
      $countInput.val($output.val());
      updateCounts();
      setTab('count');
      $countInput.trigger('focus');
    });

    function updateCounts() {
      var text = $countInput.val();
      var chars = text.length;
      var charsNoSpace = text.replace(/\s/g, '').length;
      var words = text.trim() ? text.trim().split(/\s+/).length : 0;
      var lines = text ? text.split(/\n/).length : 0;
      $countChars.text(chars.toLocaleString());
      $countCharsNoSpace.text(charsNoSpace.toLocaleString());
      $countWords.text(words.toLocaleString());
      $countLines.text(lines.toLocaleString());
    }
    $countInput.on('input', updateCounts);

    setTab('gen');
    updateOutputCount();
    updateCounts();
  }

  // ---------- Test file generator ----------
  // Builds a dummy file of a requested size, named with the chosen
  // extension, entirely client-side — for exercising upload flows / file
  // size limits. Three tiers, from most to least "real":
  //  1. REAL_EXTS — genuinely valid, openable files built with libraries
  //     already loaded by this app (jsPDF-equivalent hand-rolled PDF,
  //     JSZip for docx/xlsx-as-zip/zip, SheetJS for xlsx/xls, canvas for
  //     jpg/png/webp, hand-rolled BMP/WAV). Padded as close to the
  //     requested size as the format allows — exact for byte-container
  //     formats, approximate for compressed/encoded ones (images).
  //  2. TEXT_EXTS — a minimal valid wrapper for the format (so it at least
  //     opens as plain text/XML) padded with Lorem Ipsum to an exact size.
  //  3. Everything else — real magic-byte header (so naive content-sniffing
  //     recognizes the type) followed by pseudo-random filler. This does
  //     NOT open as a real file of that format — no client-side encoder is
  //     available for these (legacy OLE doc/ppt, audio/video codecs,
  //     rar/7z, tiff/heic, gif). Only extension and byte size are exact.
  var TEXT_EXTS = ['txt', 'md', 'csv', 'json', 'xml', 'html', 'css', 'js', 'ts', 'py', 'sql', 'svg', 'rtf'];
  var REAL_EXTS = ['pdf', 'docx', 'xlsx', 'xls', 'zip', 'jpg', 'jpeg', 'png', 'webp', 'bmp', 'wav'];

  function asciiBytes(str) {
    var arr = [];
    for (var i = 0; i < str.length; i++) arr.push(str.charCodeAt(i) & 0xFF);
    return arr;
  }
  function riffHeader(formatTag) {
    return asciiBytes('RIFF').concat([0x00, 0x00, 0x00, 0x00], asciiBytes(formatTag));
  }
  function isoBmffHeader(brand) {
    return [0x00, 0x00, 0x00, 0x18].concat(asciiBytes('ftyp'), asciiBytes(brand));
  }

  var OOXML_ZIP_HEADER = [0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x00, 0x00];
  var OLE_HEADER = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

  var MIME_MAP = {
    pdf: 'application/pdf', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    rtf: 'application/rtf', csv: 'text/csv', txt: 'text/plain', md: 'text/markdown',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
    gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', tiff: 'image/tiff', heic: 'image/heic',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg',
    mp4: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime', webm: 'video/webm',
    zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
    tar: 'application/x-tar', gz: 'application/gzip',
    json: 'application/json', xml: 'application/xml', html: 'text/html', css: 'text/css',
    js: 'text/javascript', ts: 'text/plain', py: 'text/x-python', sql: 'application/sql'
  };

  // Only formats with no real client-side encoder land here (see REAL_EXTS
  // above for the ones that don't).
  var MAGIC_MAP = {
    doc: OLE_HEADER, ppt: OLE_HEADER,
    pptx: OOXML_ZIP_HEADER,
    gif: asciiBytes('GIF89a'),
    tiff: [0x49, 0x49, 0x2A, 0x00],
    heic: isoBmffHeader('heic'),
    mp3: asciiBytes('ID3').concat([0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    m4a: isoBmffHeader('M4A '),
    flac: asciiBytes('fLaC'),
    ogg: asciiBytes('OggS'),
    mp4: isoBmffHeader('mp42'),
    mov: isoBmffHeader('qt  '),
    mkv: [0x1A, 0x45, 0xDF, 0xA3],
    webm: [0x1A, 0x45, 0xDF, 0xA3],
    avi: riffHeader('AVI '),
    rar: [0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x00],
    '7z': [0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C],
    gz: [0x1F, 0x8B, 0x08],
    tar: []
  };

  var TEXT_WRAP = {
    json: { prefix: '{"test_data":"', suffix: '"}' },
    xml: { prefix: '<?xml version="1.0" encoding="UTF-8"?><testFile><![CDATA[', suffix: ']]></testFile>' },
    html: { prefix: '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body><!-- ', suffix: ' --></body></html>' },
    css: { prefix: '/* test data */\nbody::before{content:"', suffix: '"}' },
    js: { prefix: '// test data\nvar testFileFiller = "', suffix: '";\n' },
    ts: { prefix: '// test data\nconst testFileFiller: string = "', suffix: '";\n' },
    py: { prefix: '# test data\ntest_file_filler = "', suffix: '"\n' },
    sql: { prefix: "-- test data\nSELECT '", suffix: "';\n" },
    svg: {
      prefix: '<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">' +
        '<defs><pattern id="grid" width="25" height="25" patternUnits="userSpaceOnUse"><path d="M25 0H0V25" fill="none" stroke="#e2e5e9" stroke-width="1"/></pattern></defs>' +
        '<rect width="400" height="300" fill="#f4f5f7"/><rect width="400" height="300" fill="url(#grid)"/>' +
        '<rect x="1" y="1" width="398" height="298" fill="none" stroke="#aeb4bd" stroke-width="2"/>' +
        '<rect x="76" y="99" width="248" height="102" fill="#ffffff" stroke="#d1d5db" stroke-width="1"/>' +
        '<text x="200" y="135" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI, Arial, sans-serif" font-weight="bold" font-size="22" fill="#1f2937">TEST IMAGE</text>' +
        '<rect x="173" y="151" width="54" height="2" fill="#1d4ed8"/>' +
        '<text x="200" y="171" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI, Arial, sans-serif" font-size="12" fill="#4b5563">SVG &#183; 400 &#215; 300 px</text><!-- ',
      suffix: ' --></svg>'
    },
    rtf: { prefix: '{\\rtf1\\ansi\\deff0 ', suffix: ' }' }
  };

  function buildTextContent(ext, totalBytes) {
    if (ext === 'csv') return repeatToLength('test,file,generator,data\n', totalBytes);
    if (ext === 'txt' || ext === 'md') return repeatToLength(LOREM_IPSUM_BASE, totalBytes);
    var wrap = TEXT_WRAP[ext] || { prefix: '', suffix: '' };
    var overhead = wrap.prefix.length + wrap.suffix.length;
    if (overhead >= totalBytes) return repeatToLength(LOREM_IPSUM_BASE, totalBytes);
    return wrap.prefix + repeatToLength(LOREM_IPSUM_BASE, totalBytes - overhead) + wrap.suffix;
  }

  function buildRandomFill(length) {
    var chunk = new Uint8Array(length);
    if (window.crypto && window.crypto.getRandomValues) {
      var STEP = 65536; // crypto.getRandomValues caps out per call
      for (var offset = 0; offset < length; offset += STEP) {
        chunk.set(window.crypto.getRandomValues(new Uint8Array(Math.min(STEP, length - offset))), offset);
      }
    } else {
      for (var i = 0; i < length; i++) chunk[i] = Math.floor(Math.random() * 256);
    }
    return chunk;
  }

  function buildBinaryBytes(ext, totalBytes) {
    var header = MAGIC_MAP[ext] || [];
    var bytes = new Uint8Array(totalBytes);
    var headerLen = Math.min(header.length, totalBytes);
    for (var h = 0; h < headerLen; h++) bytes[h] = header[h];
    var fillLen = totalBytes - headerLen;
    if (fillLen > 0) {
      // One small random "seed" tiled across the remaining space — far
      // faster than filling byte-by-byte for large requested sizes, while
      // still avoiding an all-zero (trivially compressible) file.
      var seedLen = Math.min(fillLen, 65536);
      var seed = buildRandomFill(seedLen);
      var pos = headerLen;
      while (pos < totalBytes) {
        var take = Math.min(seedLen, totalBytes - pos);
        bytes.set(seed.subarray(0, take), pos);
        pos += take;
      }
    }
    return bytes;
  }

  // ----- REAL_EXTS builders: each returns (a Promise of) a genuinely
  // openable Blob, padded as close to totalBytes as the format allows. -----

  function pad10(n) {
    var s = String(n);
    while (s.length < 10) s = '0' + s;
    return s;
  }

  // Hand-rolled minimal single-page PDF (no jsPDF dependency needed — full
  // control over byte offsets means the requested size can be hit exactly
  // via a trailing `%` comment, which PDF readers ignore like any comment).
  function buildPdfString(paddingLen) {
    var padding = paddingLen > 0 ? repeatToLength(LOREM_IPSUM_BASE, paddingLen) : '';
    var contentStream = 'BT /F1 14 Tf 20 270 Td (Generated test file) Tj ET';
    var defs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      '<< /Length ' + contentStream.length + ' >>\nstream\n' + contentStream + '\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    ];
    var body = '%PDF-1.4\n';
    var offsets = [];
    for (var i = 0; i < defs.length; i++) {
      offsets.push(body.length);
      body += (i + 1) + ' 0 obj\n' + defs[i] + '\nendobj\n';
    }
    if (padding) body += '% ' + padding + '\n';
    var xrefOffset = body.length;
    var xref = 'xref\n0 ' + (defs.length + 1) + '\n0000000000 65535 f \n';
    for (var j = 0; j < offsets.length; j++) xref += pad10(offsets[j]) + ' 00000 n \n';
    body += xref + 'trailer\n<< /Size ' + (defs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
    return body;
  }
  function buildRealPdfBlob(totalBytes) {
    var text = buildPdfString(0);
    var fillerLen = 0;
    for (var i = 0; i < 4 && text.length !== totalBytes; i++) {
      fillerLen = Math.max(0, fillerLen + (totalBytes - text.length));
      text = buildPdfString(fillerLen);
    }
    return new Blob([text], { type: 'application/pdf' });
  }

  // Hand-rolled minimal OOXML .docx via JSZip (same technique the "PDF to
  // Word" converter above uses) — STORE (no DEFLATE) so appending N bytes
  // of padding text grows the final file by ~N bytes, making the target
  // size reachable in a couple of measure-and-retry passes.
  async function buildDocxZip(paddingLen) {
    var padding = paddingLen > 0 ? repeatToLength(LOREM_IPSUM_BASE, paddingLen) : '';
    var documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body><w:p><w:r><w:t xml:space="preserve">Generated test file. ' + padding + '</w:t></w:r></w:p>' +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417"/></w:sectPr>' +
      '</w:body></w:document>';
    var contentTypesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>';
    var relsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';
    var zip = new JSZip();
    zip.file('[Content_Types].xml', contentTypesXml);
    zip.folder('_rels').file('.rels', relsXml);
    zip.folder('word').file('document.xml', documentXml);
    return zip.generateAsync({ type: 'blob', compression: 'STORE', mimeType: MIME_MAP.docx });
  }
  async function buildRealDocxBlob(totalBytes) {
    var blob = await buildDocxZip(0);
    var fillerLen = 0;
    for (var i = 0; i < 2 && blob.size !== totalBytes; i++) {
      fillerLen = Math.max(0, fillerLen + (totalBytes - blob.size));
      blob = await buildDocxZip(fillerLen);
    }
    return blob;
  }

  // A generic .zip containing one padded text file (STORE mode — same
  // exact-size-by-measurement trick as the docx builder above).
  async function buildZipContainer(paddingLen) {
    var content = 'Generated test file.\n' + (paddingLen > 0 ? repeatToLength(LOREM_IPSUM_BASE, paddingLen) : '');
    var zip = new JSZip();
    zip.file('test-file.txt', content);
    return zip.generateAsync({ type: 'blob', compression: 'STORE' });
  }
  async function buildRealZipBlob(totalBytes) {
    var blob = await buildZipContainer(0);
    var fillerLen = 0;
    for (var i = 0; i < 2 && blob.size !== totalBytes; i++) {
      fillerLen = Math.max(0, fillerLen + (totalBytes - blob.size));
      blob = await buildZipContainer(fillerLen);
    }
    return blob;
  }

  // SheetJS workbook, padding spread across multiple rows (one cell can't
  // exceed Excel's ~32,767-character limit) so even a large requested size
  // stays a workbook Excel accepts rather than one oversized cell.
  function buildPaddedWorkbook(paddingLen) {
    var CELL_CAP = 30000;
    var rows = [['Generated test file']];
    var remaining = paddingLen;
    while (remaining > 0) {
      var take = Math.min(CELL_CAP, remaining);
      rows.push([repeatToLength(LOREM_IPSUM_BASE, take)]);
      remaining -= take;
    }
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
    return wb;
  }
  function buildRealXlsxBlob(totalBytes) {
    var out = XLSX.write(buildPaddedWorkbook(0), { bookType: 'xlsx', type: 'array', compression: false });
    var fillerLen = 0;
    for (var i = 0; i < 2 && out.length !== totalBytes; i++) {
      fillerLen = Math.max(0, fillerLen + (totalBytes - out.length));
      out = XLSX.write(buildPaddedWorkbook(fillerLen), { bookType: 'xlsx', type: 'array', compression: false });
    }
    return new Blob([out], { type: MIME_MAP.xlsx });
  }
  function buildRealXlsBlob(totalBytes) {
    var out = XLSX.write(buildPaddedWorkbook(0), { bookType: 'biff8', type: 'array' });
    var fillerLen = 0;
    for (var i = 0; i < 2 && out.length !== totalBytes; i++) {
      fillerLen = Math.max(0, fillerLen + (totalBytes - out.length));
      out = XLSX.write(buildPaddedWorkbook(fillerLen), { bookType: 'biff8', type: 'array' });
    }
    return new Blob([out], { type: MIME_MAP.xls });
  }

  // Real raster image via canvas.toBlob: a neutral placeholder card (grid,
  // frame, title, format and dimensions) encoded small, then padded with
  // format-legal filler (PNG tEXt / JPEG COM / WebP JUNK chunks) up to the
  // requested size.
  function drawTestScene(ctx, w, h, label) {
    var s = Math.min(w, h);
    ctx.fillStyle = '#f4f5f7';
    ctx.fillRect(0, 0, w, h);
    var step = Math.max(8, Math.round(s / 12));
    ctx.strokeStyle = '#e2e5e9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = step; x < w; x += step) { ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); }
    for (var y = step; y < h; y += step) { ctx.moveTo(0, y + 0.5); ctx.lineTo(w, y + 0.5); }
    ctx.stroke();
    var border = Math.max(1, Math.round(s * 0.006));
    ctx.strokeStyle = '#aeb4bd';
    ctx.lineWidth = border;
    ctx.strokeRect(border / 2, border / 2, w - border, h - border);

    var cardW = w * 0.62;
    var cardH = s * 0.34;
    var cardX = (w - cardW) / 2;
    var cardY = (h - cardH) / 2;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.strokeStyle = '#d1d5db';
    ctx.lineWidth = Math.max(1, Math.round(s * 0.003));
    ctx.strokeRect(cardX, cardY, cardW, cardH);

    var cx = w / 2;
    var cy = h / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1f2937';
    ctx.font = 'bold ' + Math.max(8, Math.round(s * 0.075)) + 'px "Segoe UI", Arial, sans-serif';
    ctx.fillText('TEST IMAGE', cx, cy - s * 0.05);
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(cx - s * 0.09, cy + s * 0.005, s * 0.18, Math.max(1, Math.round(s * 0.008)));
    ctx.fillStyle = '#4b5563';
    ctx.font = Math.max(6, Math.round(s * 0.04)) + 'px "Segoe UI", Arial, sans-serif';
    ctx.fillText((label ? label + '  \u00B7  ' : '') + w + ' \u00D7 ' + h + ' px', cx, cy + s * 0.07);
  }
  function buildSceneCanvas(width, height, label) {
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    drawTestScene(canvas.getContext('2d'), width, height, label);
    return canvas;
  }
  function canvasToBlobAsync(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('เข้ารหัสรูปภาพล้มเหลว')); }, mime, quality);
    });
  }

  var CRC32_TABLE = null;
  function crc32(bytes) {
    if (!CRC32_TABLE) {
      CRC32_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC32_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  var IMAGE_PAD_BLOCK = 1024 * 1024;
  function fillPadding(buf, start, end) {
    var src = 'test-file padding ';
    for (var i = start; i < end; i++) buf[i] = src.charCodeAt((i - start) % src.length);
  }
  // Splits `rem` bytes into segment sizes within [minTotal, maxTotal]; a
  // leftover smaller than minTotal is left unfilled.
  function splitPadding(rem, maxTotal, minTotal) {
    var sizes = [];
    while (rem >= minTotal) {
      var take = Math.min(maxTotal, rem);
      if (rem - take > 0 && rem - take < minTotal) take = rem - minTotal;
      sizes.push(take);
      rem -= take;
    }
    return sizes;
  }
  function pngTextChunk(total) {
    var chunk = new Uint8Array(total);
    var dv = new DataView(chunk.buffer);
    dv.setUint32(0, total - 12);
    writeAscii(chunk, 4, 'tEXt');
    writeAscii(chunk, 8, 'Comment'); // keyword + NUL separator at [15]
    fillPadding(chunk, 16, total - 4);
    dv.setUint32(total - 4, crc32(chunk.subarray(4, total - 4)));
    return chunk;
  }
  function jpegComSegment(total) {
    var seg = new Uint8Array(total);
    seg[0] = 0xFF; seg[1] = 0xFE;
    seg[2] = ((total - 2) >> 8) & 0xFF; seg[3] = (total - 2) & 0xFF;
    fillPadding(seg, 4, total);
    return seg;
  }
  function isAsciiAt(bytes, offset, str) {
    for (var i = 0; i < str.length; i++) if (bytes[offset + i] !== str.charCodeAt(i)) return false;
    return true;
  }
  async function padImageBlob(ext, blob, totalBytes) {
    var extra = totalBytes - blob.size;
    if (extra <= 0) return blob;
    var bytes = new Uint8Array(await blob.arrayBuffer());
    var cache = {};
    var parts = null;
    if (ext === 'png' && isAsciiAt(bytes, bytes.length - 8, 'IEND')) {
      var iend = bytes.length - 12;
      parts = [bytes.subarray(0, iend)];
      splitPadding(extra, IMAGE_PAD_BLOCK, 20).forEach(function (size) {
        parts.push(cache[size] || (cache[size] = pngTextChunk(size)));
      });
      parts.push(bytes.subarray(iend));
    } else if ((ext === 'jpg' || ext === 'jpeg') && bytes[0] === 0xFF && bytes[1] === 0xD8) {
      parts = [bytes.subarray(0, 2)];
      splitPadding(extra, 65537, 4).forEach(function (size) {
        parts.push(cache[size] || (cache[size] = jpegComSegment(size)));
      });
      parts.push(bytes.subarray(2));
    } else if (ext === 'webp' && isAsciiAt(bytes, 0, 'RIFF') && isAsciiAt(bytes, 8, 'WEBP') && extra >= 8) {
      // RIFF chunks stay even-aligned, so an odd request ends 1 byte short.
      var dataLen = (extra - 8) & ~1;
      var head = bytes.slice(0, 12);
      new DataView(head.buffer).setUint32(4, bytes.length - 8 + 8 + dataLen, true);
      var chunkHead = new Uint8Array(8);
      writeAscii(chunkHead, 0, 'JUNK');
      new DataView(chunkHead.buffer).setUint32(4, dataLen, true);
      parts = [head, bytes.subarray(12), chunkHead];
      var block = new Uint8Array(Math.min(IMAGE_PAD_BLOCK, dataLen));
      fillPadding(block, 0, block.length);
      for (var left = dataLen; left > 0; left -= block.length) {
        parts.push(left >= block.length ? block : block.subarray(0, left));
      }
    }
    return parts ? new Blob(parts, { type: blob.type }) : blob;
  }
  async function buildRealImageBlob(ext, totalBytes) {
    var mime = MIME_MAP[ext];
    var quality = (ext === 'jpg' || ext === 'jpeg') ? 0.92 : undefined;
    var width = 1200;
    var height = 900;
    var blob = await canvasToBlobAsync(buildSceneCanvas(width, height, ext.toUpperCase()), mime, quality);
    for (var i = 0; i < 10 && blob.size > totalBytes && width > 16; i++) {
      width = Math.max(16, Math.round(width * Math.sqrt(totalBytes / blob.size) * 0.9));
      height = Math.max(12, Math.round(width * 0.75));
      blob = await canvasToBlobAsync(buildSceneCanvas(width, height, ext.toUpperCase()), mime, quality);
    }
    return padImageBlob(ext, blob, totalBytes);
  }

  // Hand-rolled uncompressed 24bpp BMP of the same scene. Size is pure
  // arithmetic; any remainder becomes a gap before the pixel data
  // (bfOffBits), so the target is hit exactly.
  var BMP_MAX_SIDE = 4000; // keeps canvas within browser size limits
  function buildBmpBlob(totalBytes) {
    var HEADER_SIZE = 54;
    var available = Math.max(3, totalBytes - HEADER_SIZE);
    var width = Math.min(BMP_MAX_SIDE, Math.max(1, Math.round(Math.sqrt(available / 3 * 4 / 3))));
    var rowSize = Math.ceil(width * 3 / 4) * 4;
    var height = Math.max(1, Math.min(Math.floor(available / rowSize), Math.round(width * 0.75)));
    var pixelDataSize = rowSize * height;
    var gap = Math.max(0, totalBytes - HEADER_SIZE - pixelDataSize);
    var pixelOffset = HEADER_SIZE + gap;
    var fileSize = pixelOffset + pixelDataSize;
    var buf = new Uint8Array(fileSize);
    var dv = new DataView(buf.buffer);
    buf[0] = 0x42; buf[1] = 0x4D; // 'BM'
    dv.setUint32(2, fileSize, true);
    dv.setUint32(10, pixelOffset, true);
    dv.setUint32(14, 40, true);
    dv.setInt32(18, width, true);
    dv.setInt32(22, height, true);
    dv.setUint16(26, 1, true);
    dv.setUint16(28, 24, true);
    dv.setUint32(34, pixelDataSize, true);
    dv.setInt32(38, 2835, true);
    dv.setInt32(42, 2835, true);
    var rgba = buildSceneCanvas(width, height, 'BMP').getContext('2d').getImageData(0, 0, width, height).data;
    for (var y = 0; y < height; y++) {
      var src = (height - 1 - y) * width * 4; // BMP rows are bottom-up
      var dst = pixelOffset + y * rowSize;
      for (var x = 0; x < width; x++, src += 4, dst += 3) {
        buf[dst] = rgba[src + 2];
        buf[dst + 1] = rgba[src + 1];
        buf[dst + 2] = rgba[src];
      }
    }
    return new Blob([buf], { type: MIME_MAP.bmp });
  }

  // Hand-rolled 16-bit mono PCM WAV (silence) — like BMP, an uncompressed
  // format where size is pure arithmetic, so the target is hit exactly
  // (within 1 byte, rounded to a whole sample).
  function writeAscii(buf, offset, str) {
    for (var i = 0; i < str.length; i++) buf[offset + i] = str.charCodeAt(i) & 0xFF;
  }
  function buildWavBlob(totalBytes) {
    var HEADER_SIZE = 44;
    var dataSize = Math.max(0, totalBytes - HEADER_SIZE);
    dataSize -= (dataSize % 2); // whole 16-bit samples
    var fileSize = HEADER_SIZE + dataSize;
    var buf = new Uint8Array(fileSize);
    var dv = new DataView(buf.buffer);
    var sampleRate = 44100;
    writeAscii(buf, 0, 'RIFF');
    dv.setUint32(4, fileSize - 8, true);
    writeAscii(buf, 8, 'WAVE');
    writeAscii(buf, 12, 'fmt ');
    dv.setUint32(16, 16, true);
    dv.setUint16(20, 1, true);
    dv.setUint16(22, 1, true);
    dv.setUint32(24, sampleRate, true);
    dv.setUint32(28, sampleRate * 2, true);
    dv.setUint16(32, 2, true);
    dv.setUint16(34, 16, true);
    writeAscii(buf, 36, 'data');
    dv.setUint32(40, dataSize, true);
    return new Blob([buf], { type: MIME_MAP.wav });
  }

  async function buildRealBlob(ext, totalBytes) {
    switch (ext) {
      case 'pdf': return buildRealPdfBlob(totalBytes);
      case 'docx': return buildRealDocxBlob(totalBytes);
      case 'xlsx': return buildRealXlsxBlob(totalBytes);
      case 'xls': return buildRealXlsBlob(totalBytes);
      case 'zip': return buildRealZipBlob(totalBytes);
      case 'jpg': case 'jpeg': case 'png': case 'webp': return buildRealImageBlob(ext, totalBytes);
      case 'bmp': return buildBmpBlob(totalBytes);
      case 'wav': return buildWavBlob(totalBytes);
    }
  }

  function fileTimestamp(d) {
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function initTestFileView() {
    var $extSelect = $('#testfile-ext');
    var $sizeInput = $('#testfile-size');
    var $unitSelect = $('#testfile-unit');
    var $nameInput = $('#testfile-filename');
    var $btnGenerate = $('#btn-testfile-generate');
    var $statusEl = $('#testfile-status');

    var UNIT_BYTES = { b: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 };
    var MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB safety cap — larger blobs risk crashing the tab

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      $btnGenerate.prop('disabled', busy);
      $btnGenerate.toggleClass('busy', busy);
      $btnGenerate.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
    }

    $btnGenerate.on('click', async function () {
      var sizeVal = parseFloat($sizeInput.val());
      if (!sizeVal || sizeVal <= 0) { setStatus('กรุณาระบุขนาดไฟล์ที่มากกว่า 0', 'bad'); return; }
      var totalBytes = Math.round(sizeVal * (UNIT_BYTES[$unitSelect.val()] || 1));
      if (totalBytes <= 0) { setStatus('กรุณาระบุขนาดไฟล์ที่มากกว่า 0', 'bad'); return; }
      if (totalBytes > MAX_BYTES) { setStatus('ขนาดไฟล์เกินขีดจำกัด 2 GB ต่อไฟล์', 'bad'); return; }

      var ext = $extSelect.val();
      var baseName = ($nameInput.val() || 'test-file').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'test-file';
      baseName += '-' + fileTimestamp(new Date()); // avoid overwriting earlier downloads
      var fileName = baseName + '.' + ext;

      setBusy(true);
      setStatus('', 'neutral');
      try {
        var blob;
        if (REAL_EXTS.indexOf(ext) !== -1) {
          blob = await buildRealBlob(ext, totalBytes);
        } else if (TEXT_EXTS.indexOf(ext) !== -1) {
          blob = new Blob([buildTextContent(ext, totalBytes)], { type: MIME_MAP[ext] || 'text/plain' });
        } else {
          blob = new Blob([buildBinaryBytes(ext, totalBytes)], { type: MIME_MAP[ext] || 'application/octet-stream' });
        }
        var sizeNote = blob.size === totalBytes ? formatSize(blob.size) : formatSize(blob.size) + ' — ขอไว้ ' + formatSize(totalBytes);
        var res = await deliverFiles([{ name: fileName, blob: blob }], baseName);
        setStatus((res.status === 'saved' ? 'สร้างไฟล์และบันทึกสำเร็จ (' : 'สร้างไฟล์และส่งเรียบร้อย (') + sizeNote + ')', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setBusy(false);
      }
    });
  }

  // ---------- Video convert (ffmpeg.wasm) ----------
  // Unlike every other library in this app, @ffmpeg/ffmpeg 0.12 ships ESM
  // only, so it's loaded with dynamic import() (valid in a classic script,
  // just not a static `import` statement) instead of a <script src> tag in
  // index.html — and only once the user actually opens this view, since the
  // core is a ~30MB WASM download nobody should pay for on every page load.
  // The single-thread core (dist/esm) is used deliberately: the multi-thread
  // core needs cross-origin-isolation (COOP/COEP) response headers, which a
  // plain static file host (see .claude/launch.json, GitHub Pages, etc.)
  // does not guarantee.
  //
  // FFmpeg's own worker (dist/esm/worker.js) does `new Worker(cdnURL)`
  // internally, which every browser blocks with a SecurityError because
  // worker scripts must be same-origin — same underlying restriction noted
  // for pdf.worker above, just enforced for a different API. The fix is the
  // same shape as toBlobURL() already does for the core: fetch the worker
  // script's text ourselves, rewrite its two relative imports (./const.js,
  // ./errors.js) to absolute CDN URLs, and hand FFmpeg a blob: URL of that
  // (via classWorkerURL) — blob: URLs share this page's origin, so the
  // Worker constructor allows it. Must be the dist/esm core build too (not
  // dist/umd): FFmpeg's module-worker fallback path does
  // `(await import(coreURL)).default`, which is `undefined` for a UMD
  // script, silently failing core init ("failed to import ffmpeg-core.js").
  var FFMPEG_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm/';
  var FFMPEG_JS_URL = 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/+esm';
  var FFMPEG_UTIL_URL = 'https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/+esm';
  var FFMPEG_CORE_BASE = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm';

  var VIDEO_FORMATS = {
    mp4: { label: 'MP4', ext: 'mp4', mime: 'video/mp4', fromExts: ['mp4'] },
    mkv: { label: 'MKV (Matroska)', ext: 'mkv', mime: 'video/x-matroska', fromExts: ['mkv'] },
    avi: { label: 'AVI', ext: 'avi', mime: 'video/x-msvideo', fromExts: ['avi'] },
    mov: { label: 'MOV (QuickTime)', ext: 'mov', mime: 'video/quicktime', fromExts: ['mov'] },
    wmv: { label: 'WMV', ext: 'wmv', mime: 'video/x-ms-wmv', fromExts: ['wmv'] },
    flv: { label: 'FLV', ext: 'flv', mime: 'video/x-flv', fromExts: ['flv'] },
    webm: { label: 'WebM', ext: 'webm', mime: 'video/webm', fromExts: ['webm'] },
    mpeg: { label: 'MPEG / MPG', ext: 'mpg', mime: 'video/mpeg', fromExts: ['mpeg', 'mpg'] },
    '3gp': { label: '3GP', ext: '3gp', mime: 'video/3gpp', fromExts: ['3gp'] },
    vob: { label: 'VOB', ext: 'vob', mime: 'video/dvd', fromExts: ['vob'] },
    m4v: { label: 'M4V', ext: 'm4v', mime: 'video/x-m4v', fromExts: ['m4v'] },
    ts: { label: 'TS / MTS / M2TS', ext: 'ts', mime: 'video/mp2t', fromExts: ['ts', 'mts', 'm2ts'] },
    gif: { label: 'GIF (เคลื่อนไหว)', ext: 'gif', mime: 'image/gif', fromExts: ['gif'] }
  };
  var VIDEO_FORMAT_ORDER = ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'mpeg', '3gp', 'vob', 'm4v', 'ts', 'gif'];
  // Every encoder below needs even width/height (chroma subsampling), so
  // every non-GIF, non-3GP target scales down to the nearest even pixel
  // instead of failing outright on odd-dimensioned source video.
  var EVEN_SCALE_FILTER = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';

  function buildFfmpegArgs(inputName, outFmt, opts) {
    var fmt = VIDEO_FORMATS[outFmt];
    var outName = 'output.' + fmt.ext;
    var args = ['-i', inputName];
    switch (outFmt) {
      case 'mp4':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', outName]);
        break;
      case 'm4v':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', outName]);
        break;
      case 'mkv':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', outName]);
        break;
      case 'mov':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', outName]);
        break;
      case 'ts':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mpegts', outName]);
        break;
      case 'webm':
        // -pix_fmt yuv420p matters more here than for the other targets:
        // libvpx's auto_alt_ref refuses to init on a source with an alpha
        // channel (common for GIF input) unless the alpha is stripped first.
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-pix_fmt', 'yuv420p', '-c:v', 'libvpx', '-b:v', '1500k', '-c:a', 'libvorbis', outName]);
        break;
      case 'avi':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'mpeg4', '-vtag', 'xvid', '-qscale:v', '4', '-c:a', 'libmp3lame', outName]);
        break;
      case 'wmv':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'wmv2', '-b:v', '2000k', '-c:a', 'wmav2', outName]);
        break;
      case 'flv':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'flv', '-b:v', '1500k', '-c:a', 'libmp3lame', outName]);
        break;
      case 'mpeg':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'mpeg2video', '-b:v', '3000k', '-c:a', 'mp2', '-f', 'mpeg', outName]);
        break;
      case 'vob':
        args = args.concat(['-vf', EVEN_SCALE_FILTER, '-c:v', 'mpeg2video', '-b:v', '4000k', '-c:a', 'ac3', '-f', 'mpeg', outName]);
        break;
      case '3gp':
        // h263 only accepts a handful of fixed frame sizes, so this target
        // ignores the source aspect ratio and forces QCIF instead of the
        // generic even-dimension scale used by every other format above.
        args = args.concat(['-vf', 'scale=176:144', '-c:v', 'h263', '-c:a', 'aac', '-ar', '8000', '-b:a', '32k', outName]);
        break;
      case 'gif':
        var fps = opts.gifFps || 10;
        var width = opts.gifWidth || 480;
        args = args.concat(['-vf', 'fps=' + fps + ',scale=' + width + ':-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer', outName]);
        break;
    }
    return { args: args, outName: outName };
  }

  var ffmpegLoadPromise = null;
  var ffmpegProgressHandler = null;
  function loadFFmpegEngine() {
    if (!ffmpegLoadPromise) {
      ffmpegLoadPromise = (async function () {
        var workerRes = await fetch(FFMPEG_BASE + 'worker.js');
        if (!workerRes.ok) throw new Error('ไม่สามารถโหลดตัวแปลงวิดีโอได้ (worker.js)');
        var workerText = await workerRes.text();
        // The CSP (worker-src 'self' blob:) also covers a module worker's own
        // imports, so its CDN deps (./const.js, ./errors.js) are re-served as
        // blob: URLs too instead of absolute CDN URLs.
        var depNames = [];
        workerText.replace(/from\s*["']\.\/([\w-]+\.js)["']/g, function (m, name) { depNames.push(name); return m; });
        var depUrls = {};
        for (var d = 0; d < depNames.length; d++) {
          var depRes = await fetch(FFMPEG_BASE + depNames[d]);
          if (!depRes.ok) throw new Error('ไม่สามารถโหลดตัวแปลงวิดีโอได้ (' + depNames[d] + ')');
          depUrls[depNames[d]] = URL.createObjectURL(new Blob([await depRes.text()], { type: 'text/javascript' }));
        }
        workerText = workerText.replace(/from\s*(["'])\.\/([\w-]+\.js)\1/g, function (m, q, name) { return 'from ' + q + depUrls[name] + q; });
        var workerBlobUrl = URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' }));

        var ffmpegMod = await import(/* webpackIgnore: true */ FFMPEG_JS_URL);
        var utilMod = await import(/* webpackIgnore: true */ FFMPEG_UTIL_URL);
        var ffmpeg = new ffmpegMod.FFmpeg();
        ffmpeg.on('progress', function (e) { if (ffmpegProgressHandler) ffmpegProgressHandler(e); });
        await ffmpeg.load({
          classWorkerURL: workerBlobUrl,
          coreURL: await utilMod.toBlobURL(FFMPEG_CORE_BASE + '/ffmpeg-core.js', 'text/javascript'),
          wasmURL: await utilMod.toBlobURL(FFMPEG_CORE_BASE + '/ffmpeg-core.wasm', 'application/wasm')
        });
        return ffmpeg;
      })().catch(function (err) {
        ffmpegLoadPromise = null; // allow a retry instead of caching the failure
        throw err;
      });
    }
    return ffmpegLoadPromise;
  }

  // Wires up the "video convert" view once its markup (views/video-convert.html)
  // has been fetched and mounted — see videoConvertViewReady above. A "from"
  // + "to" dropdown pair (populated from VIDEO_FORMATS, not hardcoded twice
  // in the markup) covers every pair — unlike the explicit per-pair PAIRS
  // map in initConvertFilesView, ffmpeg transcodes any supported input to
  // any supported output through the same one-argument-array pipeline built
  // by buildFfmpegArgs above, so "from" only drives the dropzone's accepted
  // extension/validation, not a different code path.
  function initVideoConvertView() {
    var state = { file: null };

    var $dropzone = $('#video-dropzone');
    var $dropzoneTitle = $('#video-dropzone-title');
    var $fileInput = $('#video-file-input');
    var $uploadError = $('#video-upload-error');
    var $docCard = $('#video-doc-card');
    var $docName = $('#video-doc-name');
    var $docMeta = $('#video-doc-meta');
    var $panel = $('#video-panel');
    var $formatFrom = $('#video-format-from');
    var $formatSelect = $('#video-format');
    var $gifOptions = $('#video-gif-options');
    var $gifHint = $('#video-gif-hint');
    var $gifFps = $('#video-gif-fps');
    var $gifWidth = $('#video-gif-width');
    var $btnConvert = $('#btn-video-convert');
    var $progress = $('#video-progress');
    var $statusEl = $('#video-status');

    VIDEO_FORMAT_ORDER.forEach(function (key) {
      var opt = '<option value="' + key + '">' + VIDEO_FORMATS[key].label + '</option>';
      $formatFrom.append(opt);
      $formatSelect.append(opt);
    });
    $formatFrom.val('mp4');
    $formatSelect.val('mkv');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      $btnConvert.prop('disabled', busy);
      $btnConvert.toggleClass('busy', busy);
      $btnConvert.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $formatFrom.prop('disabled', busy);
      $formatSelect.prop('disabled', busy);
      $progress.toggleClass('hidden', !busy);
      if (!busy) $progress.find('.progress-fill').css('width', '0%');
    }
    function updateProgress(e) {
      // ffmpeg.wasm passes { progress, time }; progress can be outside 0..1 for some inputs.
      var frac = e && typeof e.progress === 'number' ? e.progress : 0;
      var pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      $progress.find('.progress-fill').css('width', pct + '%');
      setStatus('กำลังแปลงไฟล์… ' + pct + '%', 'neutral');
    }
    function showUploadError(msg) { $uploadError.text(msg || ''); }

    function refreshDropzoneForFrom() {
      var fmt = VIDEO_FORMATS[$formatFrom.val()];
      $fileInput.attr('accept', fmt.fromExts.map(function (e) { return '.' + e; }).join(','));
      $dropzoneTitle.text('ลากไฟล์ ' + fmt.label + ' มาวางที่นี่');
      // Switching "from" invalidates whatever was already uploaded under
      // the previous format, same as switching pairs in initConvertFilesView.
      if (state.file) {
        state.file = null;
        $docCard.css('display', 'none');
        $panel.css('display', 'none');
      }
      showUploadError('');
      setStatus('', 'neutral');
    }
    $formatFrom.on('change', function () {
      if ($formatFrom.val() === $formatSelect.val()) {
        var idx = VIDEO_FORMAT_ORDER.indexOf($formatFrom.val());
        $formatSelect.val(VIDEO_FORMAT_ORDER[(idx + 1) % VIDEO_FORMAT_ORDER.length]);
      }
      refreshDropzoneForFrom();
    });
    refreshDropzoneForFrom();

    $formatSelect.on('change', function () {
      if ($formatSelect.val() === $formatFrom.val()) {
        var idx = VIDEO_FORMAT_ORDER.indexOf($formatSelect.val());
        $formatFrom.val(VIDEO_FORMAT_ORDER[(idx + 1) % VIDEO_FORMAT_ORDER.length]);
      }
      var isGif = $formatSelect.val() === 'gif';
      $gifOptions.css('display', isGif ? 'grid' : 'none');
      $gifHint.css('display', isGif ? 'block' : 'none');
    });

    function handleFile(file) {
      var fromFmt = VIDEO_FORMATS[$formatFrom.val()];
      var ext = (file.name.split('.').pop() || '').toLowerCase();
      if (fromFmt.fromExts.indexOf(ext) === -1) {
        showUploadError('ไฟล์นี้ไม่ใช่ ' + fromFmt.label + ' — เลือกฟอร์แมตต้นทางให้ตรงกับไฟล์ในช่อง "จากไฟล์" ก่อน หรืออัปโหลดไฟล์ ' + fromFmt.label);
        return;
      }
      showUploadError('');
      state.file = file;
      $docName.text(file.name);
      $docMeta.text(ext.toUpperCase() + ' · ' + formatSize(file.size));
      $docCard.css('display', 'flex');
      $panel.css('display', 'block');
      setStatus('', 'neutral');
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $docCard.find('#video-doc-clear').on('click', function () {
      state.file = null;
      $docCard.css('display', 'none');
      $panel.css('display', 'none');
      setStatus('', 'neutral');
    });

    $btnConvert.on('click', async function () {
      if (!state.file) return;
      var outFmt = $formatSelect.val();
      var opts = { gifFps: parseInt($gifFps.val(), 10) || 10, gifWidth: parseInt($gifWidth.val(), 10) || 480 };

      setBusy(true);
      setStatus('กำลังโหลดตัวแปลงวิดีโอ (ครั้งแรกใช้เวลาสักครู่ ~30MB)…', 'neutral');
      var inputName = null;
      var outputName = null;
      var ffmpeg = null;
      try {
        ffmpeg = await loadFFmpegEngine();
        ffmpegProgressHandler = updateProgress;

        var inputExt = (state.file.name.split('.').pop() || 'bin').toLowerCase();
        inputName = 'input.' + inputExt;
        var data = new Uint8Array(await state.file.arrayBuffer());
        await ffmpeg.writeFile(inputName, data);

        setStatus('กำลังแปลงไฟล์…', 'neutral');
        var built = buildFfmpegArgs(inputName, outFmt, opts);
        outputName = built.outName;
        // ffmpeg.exec() resolves with ffmpeg's own process exit code instead
        // of rejecting on failure — a non-zero code (e.g. an encoder that
        // refuses this input, like libvpx on a source with an alpha
        // channel) still resolves, so it has to be checked explicitly or a
        // broken/empty file would silently reach deliverFiles below.
        var exitCode = await ffmpeg.exec(built.args);
        if (exitCode !== 0) throw new Error('แปลงไฟล์ไม่สำเร็จ — ไฟล์ต้นฉบับหรือฟอร์แมตปลายทางนี้อาจไม่รองรับ (ffmpeg exit code ' + exitCode + ')');

        var outData = await ffmpeg.readFile(outputName);
        if (!outData || !outData.length) throw new Error('แปลงไฟล์ไม่สำเร็จ — ได้ไฟล์ผลลัพธ์ว่างเปล่า');
        var fmt = VIDEO_FORMATS[outFmt];
        var outBlob = new Blob([outData], { type: fmt.mime });
        var baseName = state.file.name.replace(/\.[^.]+$/, '') || 'video';
        var outFileName = baseName + '.' + fmt.ext;

        var res = await deliverFiles([{ name: outFileName, blob: outBlob }], baseName + '-converted');
        setStatus(res.status === 'saved' ? 'แปลงและบันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        console.error(err);
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        ffmpegProgressHandler = null;
        if (ffmpeg && inputName) { try { await ffmpeg.deleteFile(inputName); } catch (e) { /* best-effort cleanup */ } }
        if (ffmpeg && outputName) { try { await ffmpeg.deleteFile(outputName); } catch (e) { /* best-effort cleanup */ } }
        setBusy(false);
      }
    });
  }

  // ---------- Video compress (Mediabunny / WebCodecs) ----------
  // Re-encodes video to H.264 MP4 at a constant quantizer (like FFmpeg CRF)
  // through the browser's WebCodecs encoder, usually hardware accelerated and
  // far faster than ffmpeg.wasm. Resolution and frame rate stay the same;
  // audio is copied untouched when MP4 can hold it. Phone/camera footage is
  // recorded at a much higher bitrate than needed and shrinks a lot; an
  // already well-compressed file may not, and a larger result is never delivered.
  var MEDIABUNNY_URL = 'https://cdn.jsdelivr.net/npm/mediabunny@1.60.0/dist/bundles/mediabunny.min.mjs';
  var VCOMP_MAX_BYTES = 2 * 1024 * 1024 * 1024; // input is streamed, but the MP4 output is built in memory
  var VCOMP_MODES = {
    // ratio: fallback bitrate vs. the source, used only when the encoder has no quantizer mode.
    quality: { quantizer: 22, ratio: 0.6, note: 'ตาเปล่าแทบแยกไม่ออกจากต้นฉบับ · เหมาะกับวิดีโอจากมือถือ/กล้องที่ไฟล์ใหญ่' },
    balanced: { quantizer: 27, ratio: 0.4, note: 'เล็กลงมากขึ้น · คุณภาพใกล้เคียงเดิม เหมาะกับส่งต่อ/อัปโหลด' },
    small: { quantizer: 31, ratio: 0.25, note: 'เล็กที่สุด · อาจเห็นความต่างในฉากที่เคลื่อนไหวเร็ว' }
  };

  var mediabunnyPromise = null;
  function loadMediabunny() {
    if (!mediabunnyPromise) {
      mediabunnyPromise = import(/* webpackIgnore: true */ MEDIABUNNY_URL).catch(function (err) {
        mediabunnyPromise = null;
        throw err;
      });
    }
    return mediabunnyPromise;
  }

  function initVideoCompressView() {
    var state = { file: null, mode: 'quality', busy: false };

    var $dropzone = $('#vcomp-dropzone');
    var $fileInput = $('#vcomp-file-input');
    var $uploadError = $('#vcomp-upload-error');
    var $docCard = $('#vcomp-doc-card');
    var $docName = $('#vcomp-doc-name');
    var $docMeta = $('#vcomp-doc-meta');
    var $panel = $('#vcomp-panel');
    var $modes = $('#vcomp-mode [data-mode]');
    var $modeNote = $('#vcomp-mode-note');
    var $btnRun = $('#btn-vcomp-run');
    var $progress = $('#vcomp-progress');
    var $statusEl = $('#vcomp-status');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      state.busy = busy;
      $btnRun.prop('disabled', busy);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $modes.prop('disabled', busy);
      $progress.toggleClass('hidden', !busy);
      if (!busy) $progress.find('.progress-fill').css('width', '0%');
    }
    function updateProgress(e) {
      var frac = e && typeof e.progress === 'number' ? e.progress : 0;
      var pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      $progress.find('.progress-fill').css('width', pct + '%');
      setStatus('กำลังบีบอัด… ' + pct + '%', 'neutral');
    }
    function renderMode() {
      $modes.each(function () {
        var on = $(this).data('mode') === state.mode;
        $(this).attr('aria-checked', on ? 'true' : 'false')
          .toggleClass('bg-accent text-accentink shadow-sm', on)
          .toggleClass('text-inksoft hover:text-ink', !on);
      });
      $modeNote.text(VCOMP_MODES[state.mode].note);
    }
    renderMode();
    $modes.on('click', function () {
      if (state.busy) return;
      state.mode = $(this).data('mode');
      renderMode();
      setStatus('', 'neutral');
    });

    function handleFile(file) {
      var ext = (file.name.split('.').pop() || '').toLowerCase();
      var okType = /^video\//i.test(file.type) || ['mp4', 'mov', 'mkv', 'webm', 'm4v', '3gp', 'ts', 'mts', 'm2ts'].indexOf(ext) !== -1;
      if (!okType) { $uploadError.text('รองรับเฉพาะไฟล์วิดีโอ'); return; }
      if (file.size > VCOMP_MAX_BYTES) { $uploadError.text('ไฟล์ใหญ่เกิน 2 GB — เบราว์เซอร์ประมวลผลไม่ไหว'); return; }
      $uploadError.text('');
      state.file = file;
      $docName.text(file.name);
      $docMeta.text((ext ? ext.toUpperCase() + ' · ' : '') + formatSize(file.size));
      $docCard.css('display', 'flex');
      $panel.css('display', 'block');
      setStatus('', 'neutral');
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      if (state.busy) return;
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if (!state.busy && $fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $('#vcomp-doc-clear').on('click', function () {
      if (state.busy) return;
      state.file = null;
      $docCard.css('display', 'none');
      $panel.css('display', 'none');
      setStatus('', 'neutral');
    });

    $btnRun.on('click', async function () {
      if (!state.file || state.busy) return;
      var file = state.file;
      var mode = VCOMP_MODES[state.mode];
      if (typeof VideoEncoder === 'undefined') {
        setStatus('เบราว์เซอร์นี้ไม่รองรับการบีบอัดวิดีโอ (WebCodecs) — ใช้ Chrome, Edge หรือ Safari เวอร์ชันล่าสุด', 'bad');
        return;
      }
      setBusy(true);
      setStatus('กำลังเตรียมตัวบีบอัดวิดีโอ…', 'neutral');
      var input = null;
      try {
        var MB = await loadMediabunny();
        if (!(await MB.canEncode('avc'))) throw new Error('เบราว์เซอร์นี้เข้ารหัส H.264 ไม่ได้');
        input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
        var videoTrack = await input.getPrimaryVideoTrack();
        if (!videoTrack) throw new Error('ไม่พบภาพวิดีโอในไฟล์นี้');
        if (!(await videoTrack.canDecode())) throw new Error('เบราว์เซอร์นี้เปิด codec วิดีโอของไฟล์นี้ไม่ได้ (' + (videoTrack.codec || 'ไม่ทราบ codec') + ')');

        var duration = await input.computeDuration();
        var srcBitrate = duration > 0 ? (file.size * 8) / duration : 0;
        var fallbackBitrate = Math.max(300000, Math.round(srcBitrate * mode.ratio));
        var output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
        var conversion = await MB.Conversion.init({
          input: input,
          output: output,
          tracks: 'primary',
          video: { codec: 'avc', forceTranscode: true, quality: new MB.Quality({ quantizer: mode.quantizer, bitrate: fallbackBitrate }) },
          // AAC audio is copied as-is; other codecs (Opus from WebM) become AAC so
          // every player can open the MP4. Without an AAC encoder, keep the default.
          audio: (await MB.canEncode('aac')) ? { codec: 'aac' } : undefined,
          showWarnings: false
        });
        if (!conversion.isValid) throw new Error('ไฟล์วิดีโอนี้ไม่รองรับ');
        var audioLost = conversion.discardedTracks.some(function (d) { return d.track.type === 'audio'; });
        conversion.onProgress = function (p) { updateProgress({ progress: p }); };
        await conversion.execute();

        var outBuf = output.target.buffer;
        if (!outBuf || !outBuf.byteLength) throw new Error('ได้ไฟล์ผลลัพธ์ว่างเปล่า');
        if (outBuf.byteLength >= file.size) {
          setStatus('ไฟล์นี้ถูกบีบอัดมาดีแล้ว ลดขนาดเพิ่มไม่ได้ในระดับนี้ (ได้ ' + formatSize(outBuf.byteLength) + ') — ลองโหมด "สมดุล" หรือ "เล็กสุด"', 'bad');
          return;
        }
        var saved = Math.round((1 - outBuf.byteLength / file.size) * 100);
        var baseName = file.name.replace(/\.[^.]+$/, '') || 'video';
        var res = await deliverFiles([{ name: baseName + '-compressed.mp4', blob: new Blob([outBuf], { type: 'video/mp4' }) }], baseName + '-compressed');
        var sizes = formatSize(file.size) + ' → ' + formatSize(outBuf.byteLength) + ' (เล็กลง ' + saved + '%)';
        setStatus((res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ · ' : 'ส่งไฟล์เรียบร้อย · ') + sizes + (audioLost ? ' · เบราว์เซอร์นี้แปลงเสียงไม่ได้ ไฟล์จึงไม่มีเสียง' : ''), audioLost ? 'bad' : 'good');
      } catch (err) {
        console.error(err);
        setStatus(err && err.code ? describeDownloadError(err) : 'บีบอัดไม่สำเร็จ — ' + ((err && err.message) || 'ไฟล์วิดีโอนี้อาจเสียหายหรือไม่รองรับ'),
          err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        if (input && input.dispose) input.dispose();
        setBusy(false);
      }
    });
  }

  // ---------- File resize ----------
  // Pads or truncates an uploaded file's raw bytes to hit an exact target
  // size — not a real compressor/upscaler. Growing is done by appending a
  // zero-filled tail (Blob concatenation, so the original bytes are never
  // read into JS memory — works fine even for large files), which most
  // formats that store their critical structure near the start (JPEG/PNG
  // trailing bytes, PDF trailing %%EOF, plain text) tolerate; shrinking
  // truncates the tail outright, which is destructive for nearly every
  // structured format (ZIP's central directory, Office, video containers
  // all keep essential structure at the end) — the view's copy and the
  // in-panel note both say so, this isn't a real "compress" feature.
  function initFileResizeView() {
    var state = { file: null };
    var MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB safety cap, same as initTestFileView
    var UNIT_BYTES = { b: 1, kb: 1024, mb: 1024 * 1024, gb: 1024 * 1024 * 1024 };

    var $dropzone = $('#fileresize-dropzone');
    var $fileInput = $('#fileresize-file-input');
    var $uploadError = $('#fileresize-upload-error');
    var $docCard = $('#fileresize-doc-card');
    var $docName = $('#fileresize-doc-name');
    var $docMeta = $('#fileresize-doc-meta');
    var $panel = $('#fileresize-panel');
    var $sizeInput = $('#fileresize-size');
    var $unitSelect = $('#fileresize-unit');
    var $directionNote = $('#fileresize-direction-note');
    var $btnRun = $('#btn-fileresize-run');
    var $progress = $('#fileresize-progress');
    var $statusEl = $('#fileresize-status');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      $btnRun.prop('disabled', busy);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $progress.toggleClass('hidden', !busy);
      if (!busy) $progress.find('.progress-fill').css('width', '100%');
    }
    function showUploadError(msg) { $uploadError.text(msg || ''); }

    function bestUnitFor(bytes) {
      if (bytes >= UNIT_BYTES.gb) return 'gb';
      if (bytes >= UNIT_BYTES.mb) return 'mb';
      if (bytes >= UNIT_BYTES.kb) return 'kb';
      return 'b';
    }

    function updateDirectionNote() {
      if (!state.file) { $directionNote.text(''); return; }
      var targetBytes = Math.round((parseFloat($sizeInput.val()) || 0) * (UNIT_BYTES[$unitSelect.val()] || 1));
      if (targetBytes > state.file.size) {
        $directionNote.removeClass('text-bad').addClass('text-good').text('จะเพิ่มขนาด (เติม ' + formatSize(targetBytes - state.file.size) + ' ต่อท้ายไฟล์)');
      } else if (targetBytes < state.file.size) {
        $directionNote.removeClass('text-good').addClass('text-bad').text('จะลดขนาด (ตัดท้ายไฟล์ทิ้ง ' + formatSize(state.file.size - targetBytes) + ' — ไฟล์มีโอกาสสูงที่จะเปิดไม่ได้)');
      } else {
        $directionNote.removeClass('text-good text-bad').text('ขนาดเป้าหมายเท่ากับไฟล์เดิมอยู่แล้ว');
      }
    }
    $sizeInput.on('input', updateDirectionNote);
    $unitSelect.on('change', updateDirectionNote);

    function handleFile(file) {
      showUploadError('');
      state.file = file;
      $docName.text(file.name);
      $docMeta.text(formatSize(file.size));
      $docCard.css('display', 'flex');
      $panel.css('display', 'block');
      setStatus('', 'neutral');
      var unit = bestUnitFor(file.size);
      $unitSelect.val(unit);
      $sizeInput.val(unit === 'b' ? file.size : Math.round((file.size / UNIT_BYTES[unit]) * 100) / 100);
      updateDirectionNote();
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $docCard.find('#fileresize-doc-clear').on('click', function () {
      state.file = null;
      $docCard.css('display', 'none');
      $panel.css('display', 'none');
      setStatus('', 'neutral');
    });

    $btnRun.on('click', async function () {
      if (!state.file) return;
      var targetBytes = Math.round((parseFloat($sizeInput.val()) || 0) * (UNIT_BYTES[$unitSelect.val()] || 1));
      if (targetBytes <= 0) { setStatus('กรุณาระบุขนาดเป้าหมายที่มากกว่า 0', 'bad'); return; }
      if (targetBytes > MAX_BYTES) { setStatus('ขนาดไฟล์เกินขีดจำกัด 2 GB', 'bad'); return; }
      if (targetBytes === state.file.size) { setStatus('ขนาดเป้าหมายเท่ากับไฟล์เดิมอยู่แล้ว ไม่ต้องปรับ', 'neutral'); return; }

      setBusy(true);
      try {
        var file = state.file;
        var blob = targetBytes > file.size
          ? new Blob([file, new Uint8Array(targetBytes - file.size)], { type: file.type || 'application/octet-stream' })
          : file.slice(0, targetBytes, file.type || 'application/octet-stream');

        var dotIdx = file.name.lastIndexOf('.');
        var baseName = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
        var ext = dotIdx > 0 ? file.name.slice(dotIdx) : '';
        var outFileName = baseName + '-resized' + ext;

        var res = await deliverFiles([{ name: outFileName, blob: blob }], baseName + '-resized');
        setStatus(res.status === 'saved' ? 'ปรับขนาดและบันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setBusy(false);
      }
    });
  }

  // ---------- File encrypt ----------
  // PDF and ZIP are the only formats with a real, verified-working
  // browser-side encryption library (see CLAUDE.md) — both are lazy-loaded
  // via dynamic import() only when this view is used, same reasoning as
  // ffmpeg.wasm above. Word/Excel/PowerPoint/WinRAR are intentionally not
  // wired up here; the view's own copy explains why for each.
  var PDF_ENCRYPT_URL = 'https://cdn.jsdelivr.net/npm/pdf-lib-plus-encrypt@1.1.0/dist/pdf-lib-plus-encrypt.esm.js';
  var ZIP_ENCRYPT_URL = 'https://cdn.jsdelivr.net/npm/@zip.js/zip.js@2.15.0/+esm';

  var pdfEncryptModPromise = null;
  // A separate module namespace from window.PDFLib (@cantoo/pdf-lib, used by
  // the convert/split/merge views) on purpose — this is an independent fork
  // (github.com/brennanmcquerry/pdf-lib-plus-encrypt) that happens to also
  // expose a global named `PDFLib` when loaded via <script src>, which would
  // silently clobber the app's existing one; importing it as an ES module
  // instead keeps its exports local to this closure only.
  function loadPdfEncryptModule() {
    if (!pdfEncryptModPromise) pdfEncryptModPromise = import(/* webpackIgnore: true */ PDF_ENCRYPT_URL);
    return pdfEncryptModPromise;
  }
  var zipEncryptModPromise = null;
  function loadZipEncryptModule() {
    if (!zipEncryptModPromise) zipEncryptModPromise = import(/* webpackIgnore: true */ ZIP_ENCRYPT_URL);
    return zipEncryptModPromise;
  }

  async function encryptPdfFile(file, password) {
    var mod = await loadPdfEncryptModule();
    var bytes = new Uint8Array(await file.arrayBuffer());
    var doc;
    try {
      doc = await mod.PDFDocument.load(bytes);
    } catch (err) {
      if (err && err.name === 'EncryptedPDFError') {
        throw new Error('ไฟล์นี้มีรหัสผ่านป้องกันอยู่แล้ว กรุณาปลดล็อกก่อน แล้วค่อยเข้ารหัสใหม่ด้วยรหัสผ่านนี้');
      }
      throw err;
    }
    await doc.encrypt({ userPassword: password, ownerPassword: password });
    var outBytes = await doc.save();
    return new Blob([outBytes], { type: 'application/pdf' });
  }

  async function encryptZipFile(file, password) {
    var mod = await loadZipEncryptModule();
    var reader = new mod.ZipReader(new mod.BlobReader(file));
    var entries;
    try {
      entries = await reader.getEntries();
    } catch (err) {
      await reader.close();
      throw new Error('ไม่สามารถอ่านไฟล์ ZIP นี้ได้ — ไฟล์อาจเสียหาย หรือมีรหัสผ่านป้องกันอยู่แล้ว');
    }
    var outWriter = new mod.BlobWriter('application/zip');
    // AES-256 (encryptionStrength 3) is the library's default whenever a
    // password is set and zipCrypto isn't forced on — left unset here on
    // purpose rather than pinned, so a future zip.js upgrade keeping its own
    // default stays in effect instead of silently going stale in this file.
    var writer = new mod.ZipWriter(outWriter, { password: password });
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (entry.directory) {
        await writer.add(entry.filename, null, { directory: true });
        continue;
      }
      var entryBlob = await entry.getData(new mod.BlobWriter());
      await writer.add(entry.filename, new mod.BlobReader(entryBlob), { password: password });
    }
    await reader.close();
    return await writer.close();
  }

  function initFileEncryptView() {
    var state = { file: null, kind: null };

    var $dropzone = $('#fileencrypt-dropzone');
    var $fileInput = $('#fileencrypt-file-input');
    var $uploadError = $('#fileencrypt-upload-error');
    var $docCard = $('#fileencrypt-doc-card');
    var $docIcon = $('#fileencrypt-doc-icon');
    var $docName = $('#fileencrypt-doc-name');
    var $docMeta = $('#fileencrypt-doc-meta');
    var $panel = $('#fileencrypt-panel');
    var $password = $('#fileencrypt-password');
    var $passwordConfirm = $('#fileencrypt-password-confirm');
    var $btnRun = $('#btn-fileencrypt-run');
    var $progress = $('#fileencrypt-progress');
    var $statusEl = $('#fileencrypt-status');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      $btnRun.prop('disabled', busy);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $progress.toggleClass('hidden', !busy);
      if (!busy) $progress.find('.progress-fill').css('width', '100%');
    }
    function showUploadError(msg) { $uploadError.text(msg || ''); }

    function handleFile(file) {
      var isPdf = /\.pdf$/i.test(file.name);
      var isZip = /\.zip$/i.test(file.name);
      if (!isPdf && !isZip) {
        showUploadError('รองรับเฉพาะไฟล์ .pdf หรือ .zip เท่านั้น — ดูฟอร์แมตที่ยังไม่รองรับด้านล่าง');
        return;
      }
      showUploadError('');
      state.file = file;
      state.kind = isPdf ? 'pdf' : 'zip';
      $docIcon.attr('class', (isPdf ? 'bi bi-file-earmark-pdf' : 'bi bi-file-earmark-zip') + ' text-xl leading-none');
      $docName.text(file.name);
      $docMeta.text((isPdf ? 'PDF' : 'ZIP') + ' · ' + formatSize(file.size));
      $docCard.css('display', 'flex');
      $panel.css('display', 'block');
      $password.val('');
      $passwordConfirm.val('');
      setStatus('', 'neutral');
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $docCard.find('#fileencrypt-doc-clear').on('click', function () {
      state.file = null;
      state.kind = null;
      $docCard.css('display', 'none');
      $panel.css('display', 'none');
      setStatus('', 'neutral');
    });

    $btnRun.on('click', async function () {
      if (!state.file) return;
      var pw = $password.val();
      if (!pw) { setStatus('กรุณาตั้งรหัสผ่าน', 'bad'); return; }
      if (pw !== $passwordConfirm.val()) { setStatus('รหัสผ่านทั้งสองช่องไม่ตรงกัน', 'bad'); return; }

      setBusy(true);
      setStatus(state.kind === 'pdf' ? 'กำลังเข้ารหัส PDF…' : 'กำลังโหลดตัวเข้ารหัส ZIP (ครั้งแรกใช้เวลาสักครู่)…', 'neutral');
      try {
        var file = state.file;
        var blob = state.kind === 'pdf' ? await encryptPdfFile(file, pw) : await encryptZipFile(file, pw);
        var dotIdx = file.name.lastIndexOf('.');
        var baseName = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
        var ext = dotIdx > 0 ? file.name.slice(dotIdx) : (state.kind === 'pdf' ? '.pdf' : '.zip');
        var outFileName = baseName + '-encrypted' + ext;

        var res = await deliverFiles([{ name: outFileName, blob: blob }], baseName + '-encrypted');
        setStatus(res.status === 'saved' ? 'เข้ารหัสและบันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        console.error(err);
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      } finally {
        setBusy(false);
      }
    });
  }

  // ---------- File decrypt ----------
  // Reverse of the encrypt view above. The password is always verified
  // first (pdf.js / zip.js reject a wrong one) and no output is produced
  // unless it is correct.
  function wrongPasswordError() {
    var err = new Error('รหัสผ่านไม่ถูกต้อง');
    err.code = 'wrong_password';
    return err;
  }
  function isPdfPasswordError(err) {
    return !!err && err.name === 'PasswordException';
  }
  // pdf.js may detach the buffer it is given, so every call reads a fresh copy.
  async function openPdfWithPassword(file, password) {
    var opts = { data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false };
    if (password !== undefined) opts.password = password;
    var task = pdfjsLib.getDocument(opts);
    try {
      await task.promise;
      return true;
    } catch (err) {
      if (isPdfPasswordError(err)) return false;
      throw err;
    } finally {
      task.destroy();
    }
  }
  async function isPdfLocked(file) {
    return !(await openPdfWithPassword(file));
  }
  async function decryptPdfFile(file, password) {
    if (!(await openPdfWithPassword(file, password))) throw wrongPasswordError();
    var src = await PDFLib.PDFDocument.load(await file.arrayBuffer(), { password: password, ignoreEncryption: true });
    var out = await PDFLib.PDFDocument.create();
    var pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(function (p) { out.addPage(p); });
    return new Blob([await out.save()], { type: 'application/pdf' });
  }

  async function readZipEntries(mod, file) {
    var reader = new mod.ZipReader(new mod.BlobReader(file));
    try {
      return { reader: reader, entries: await reader.getEntries() };
    } catch (err) {
      await reader.close();
      throw new Error('ไม่สามารถอ่านไฟล์ ZIP นี้ได้ — ไฟล์อาจเสียหาย');
    }
  }
  async function isZipLocked(file) {
    var mod = await loadZipEncryptModule();
    var zr = await readZipEntries(mod, file);
    await zr.reader.close();
    return zr.entries.some(function (e) { return e.encrypted; });
  }
  async function readZipEntry(mod, entry, password) {
    try {
      return await entry.getData(new mod.BlobWriter(), { password: password, checkSignature: true });
    } catch (err) {
      var msg = err && err.message;
      if (msg === mod.ERR_INVALID_PASSWORD || msg === mod.ERR_INVALID_SIGNATURE || msg === mod.ERR_ENCRYPTED) throw wrongPasswordError();
      if (msg === mod.ERR_UNSUPPORTED_ENCRYPTION) throw new Error('ไม่รองรับรูปแบบการเข้ารหัสของไฟล์ ZIP นี้');
      throw err;
    }
  }
  async function decryptZipFile(file, password, onProgress) {
    var mod = await loadZipEncryptModule();
    var zr = await readZipEntries(mod, file);
    try {
      var entries = zr.entries;
      // Check the password on the smallest encrypted entry before rewriting.
      var locked = entries.filter(function (e) { return e.encrypted && !e.directory; });
      locked.sort(function (a, b) { return a.compressedSize - b.compressedSize; });
      if (locked.length) await readZipEntry(mod, locked[0], password);

      var writer = new mod.ZipWriter(new mod.BlobWriter('application/zip'));
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (onProgress) onProgress(i, entries.length);
        if (entry.directory) {
          await writer.add(entry.filename, null, { directory: true, lastModDate: entry.lastModDate });
          continue;
        }
        var data = await readZipEntry(mod, entry, entry.encrypted ? password : undefined);
        await writer.add(entry.filename, new mod.BlobReader(data), { lastModDate: entry.lastModDate });
      }
      return await writer.close();
    } finally {
      await zr.reader.close();
    }
  }

  function initFileDecryptView() {
    var state = { file: null, kind: null, token: 0 };

    var $dropzone = $('#filedecrypt-dropzone');
    var $fileInput = $('#filedecrypt-file-input');
    var $uploadError = $('#filedecrypt-upload-error');
    var $docCard = $('#filedecrypt-doc-card');
    var $docIcon = $('#filedecrypt-doc-icon');
    var $docName = $('#filedecrypt-doc-name');
    var $docMeta = $('#filedecrypt-doc-meta');
    var $panel = $('#filedecrypt-panel');
    var $password = $('#filedecrypt-password');
    var $btnRun = $('#btn-filedecrypt-run');
    var $progress = $('#filedecrypt-progress');
    var $statusEl = $('#filedecrypt-status');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      $btnRun.prop('disabled', busy);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $progress.toggleClass('hidden', !busy);
      $progress.find('.progress-fill').css('width', busy ? '0%' : '100%');
    }
    function showUploadError(msg) { $uploadError.text(msg || ''); }
    function clearFile() {
      state.file = null;
      state.kind = null;
      state.token++;
      $docCard.css('display', 'none');
      $panel.css('display', 'none');
      $password.val('');
      setStatus('', 'neutral');
    }

    async function handleFile(file) {
      var isPdf = /\.pdf$/i.test(file.name);
      var isZip = /\.zip$/i.test(file.name);
      clearFile();
      if (!isPdf && !isZip) {
        showUploadError('รองรับเฉพาะไฟล์ .pdf หรือ .zip เท่านั้น');
        return;
      }
      showUploadError('');
      var token = state.token;
      var label = (isPdf ? 'PDF' : 'ZIP') + ' · ' + formatSize(file.size);
      $docIcon.attr('class', (isPdf ? 'bi bi-file-earmark-pdf' : 'bi bi-file-earmark-zip') + ' text-xl leading-none');
      $docName.text(file.name);
      $docMeta.text(label + ' · กำลังตรวจสอบ…');
      $docCard.css('display', 'flex');
      var locked;
      try {
        locked = isPdf ? await isPdfLocked(file) : await isZipLocked(file);
      } catch (err) {
        if (token !== state.token) return;
        console.error(err);
        $docMeta.text(label);
        showUploadError(isPdf ? 'ไม่สามารถอ่านไฟล์ PDF นี้ได้ — ไฟล์อาจเสียหาย' : (err && err.message) || 'ไม่สามารถอ่านไฟล์นี้ได้');
        return;
      }
      if (token !== state.token) return;
      if (!locked) {
        $docMeta.text(label + ' · ไม่มีรหัสผ่าน');
        showUploadError('ไฟล์นี้ไม่ได้ตั้งรหัสผ่านไว้ ไม่ต้องถอดรหัส');
        return;
      }
      state.file = file;
      state.kind = isPdf ? 'pdf' : 'zip';
      $docMeta.text(label + ' · มีรหัสผ่าน');
      $panel.css('display', 'block');
      $password.trigger('focus');
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $docCard.find('#filedecrypt-doc-clear').on('click', function () {
      clearFile();
      showUploadError('');
    });
    $password.on('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); $btnRun.trigger('click'); }
    });

    $btnRun.on('click', async function () {
      if (!state.file || $btnRun.prop('disabled')) return;
      var pw = $password.val();
      if (!pw) { setStatus('กรุณากรอกรหัสผ่าน', 'bad'); return; }

      setBusy(true);
      setStatus(state.kind === 'pdf' ? 'กำลังตรวจสอบรหัสผ่าน…' : 'กำลังโหลดตัวถอดรหัส ZIP (ครั้งแรกใช้เวลาสักครู่)…', 'neutral');
      try {
        var file = state.file;
        var blob = state.kind === 'pdf'
          ? await decryptPdfFile(file, pw)
          : await decryptZipFile(file, pw, function (done, total) {
            $progress.find('.progress-fill').css('width', Math.round((done / total) * 100) + '%');
            setStatus('กำลังถอดรหัส ' + done + '/' + total + '…', 'neutral');
          });
        var dotIdx = file.name.lastIndexOf('.');
        var baseName = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name;
        var ext = dotIdx > 0 ? file.name.slice(dotIdx) : (state.kind === 'pdf' ? '.pdf' : '.zip');
        var outFileName = baseName + '-decrypted' + ext;

        $password.val('');
        var res = await deliverFiles([{ name: outFileName, blob: blob }], baseName + '-decrypted');
        setStatus(res.status === 'saved' ? 'ถอดรหัสและบันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        if (err && err.code === 'wrong_password') {
          setStatus('รหัสผ่านไม่ถูกต้อง กรุณาลองใหม่', 'bad');
          $password.val('').trigger('focus');
        } else {
          console.error(err);
          setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
        }
      } finally {
        setBusy(false);
      }
    });
  }

  // ---------- OCR (Tesseract.js) ----------
  // Lazy-loaded like ffmpeg.wasm above: the script, WASM core and language
  // data (~1-3 MB per language) are only fetched once this view is used.
  // Tesseract.js wraps its CDN worker in a blob: URL itself, so the
  // same-origin Worker restriction noted for pdf.worker does not apply.
  var TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';
  var OCR_MAX_BYTES = 30 * 1024 * 1024;
  var OCR_MIN_SIDE = 2000; // screenshot-sized text reads best at ~2.5x
  var OCR_MAX_UPSCALE = 3;
  var OCR_MAX_SIDE = 4000;

  var tesseractPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tesseractPromise) {
      tesseractPromise = new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = TESSERACT_URL;
        s.onload = function () { window.Tesseract ? resolve(window.Tesseract) : reject(new Error('โหลดตัวอ่านข้อความไม่สำเร็จ')); };
        s.onerror = function () { tesseractPromise = null; reject(new Error('โหลดตัวอ่านข้อความไม่สำเร็จ ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต')); };
        document.head.appendChild(s);
      });
    }
    return tesseractPromise;
  }

  // Thai first: with English first, Tesseract splits Thai words into single letters.
  var OCR_LANGS = ['tha', 'eng'];
  var ocrWorker = null;
  var ocrProgressHandler = null;
  async function getOcrWorker() {
    if (ocrWorker) return ocrWorker;
    var T = await loadTesseract();
    ocrWorker = await T.createWorker(OCR_LANGS, 1, {
      logger: function (m) { if (ocrProgressHandler) ocrProgressHandler(m); }
    });
    return ocrWorker;
  }

  // Tesseract reads best at a fixed text size, not a fixed image size: large
  // display text upscaled to 100px+ lines gets misread (มา -> มก). Target line
  // heights (px, including Thai upper/lower marks), tried in order.
  var OCR_LINE_TARGETS = [56, 38, 80];
  var OCR_RETRY_BELOW_CONF = 88;
  var OCR_RETRY_MAX_CHARS = 300; // only short text is cheap enough to re-run

  // Normalizes colors once at native size; returns the gray canvas and its
  // measured text line height (0 when none was found).
  async function preprocessOcrImage(file) {
    var bmp = await createImageBitmap(file);
    var scale = Math.min(1, OCR_MAX_SIDE / Math.max(bmp.width, bmp.height));
    var w = Math.max(1, Math.round(bmp.width * scale));
    var h = Math.max(1, Math.round(bmp.height * scale));
    var canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // flatten transparency, otherwise it reads as black
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    var img = ctx.getImageData(0, 0, w, h);
    if (!toOcrBackgroundDistance(img.data)) toOcrGrayscale(img.data);
    var ink = removeOcrRuleLines(img.data, w, h);
    ctx.putImageData(img, 0, 0);
    return { canvas: canvas, lineHeight: measureOcrLineHeight(ink, w, h) };
  }

  // Box borders and table rules are read as a line of junk glyphs (or "|"), so
  // thin ink runs much longer than a glyph are whitened. Returns the ink mask.
  function removeOcrRuleLines(a, w, h) {
    var n = w * h;
    var ink = new Uint8Array(n);
    var i, x, y, s, k;
    // Tesseract binarizes with Otsu, so a light gray margin next to a colored
    // box can turn black there; detect rules at the same threshold.
    var cut = Math.max(128, Math.min(224, otsuThreshold(a, n)));
    for (i = 0; i < n; i++) ink[i] = a[i * 4] < cut ? 1 : 0;
    var maxThick = Math.max(6, Math.round(Math.min(w, h) * 0.004));

    // Ink thickness through (x, y) along (dx, dy), capped at maxThick + 1.
    function thickness(x, y, dx, dy) {
      var t = 1, px, py;
      for (px = x - dx, py = y - dy; t <= maxThick && px >= 0 && py >= 0 && ink[py * w + px]; px -= dx, py -= dy) t++;
      for (px = x + dx, py = y + dy; t <= maxThick && px < w && py < h && ink[py * w + px]; px += dx, py += dy) t++;
      return t;
    }
    function whiten(idx) {
      ink[idx] = 0;
      var p = idx * 4;
      a[p] = 255; a[p + 1] = 255; a[p + 2] = 255;
    }

    // Horizontal rules: no glyph row is this long without a gap.
    var minRun = Math.max(40, Math.round(w * 0.1));
    var hits = [];
    for (y = 0; y < h; y++) {
      for (x = 0; x < w;) {
        if (!ink[y * w + x]) { x++; continue; }
        for (s = x; x < w && ink[y * w + x]; x++);
        if (x - s < minRun) continue;
        for (k = s; k < x; k++) if (thickness(k, y, 0, 1) <= maxThick) hits.push(y * w + k);
      }
    }
    hits.forEach(whiten);

    // Vertical rules: glyph strokes (l, 1, |) are shorter than a text line, so
    // candidates are dropped first to measure the line height, then only runs
    // clearly taller than a line are removed.
    var cands = [];
    for (x = 0; x < w; x++) {
      for (y = 0; y < h;) {
        if (!ink[y * w + x]) { y++; continue; }
        for (s = y; y < h && ink[y * w + x]; y++);
        if (y - s < 24) continue;
        var px = [];
        for (k = s; k < y; k++) if (thickness(x, k, 1, 0) <= maxThick) px.push(k * w + x);
        cands.push({ len: y - s, px: px });
      }
    }
    if (cands.length) {
      cands.forEach(function (c) { c.px.forEach(function (idx) { ink[idx] = 0; }); });
      var lh = measureOcrLineHeight(ink, w, h);
      var minCol = Math.max(24, Math.round(lh ? lh * 1.6 : h * 0.6));
      cands.forEach(function (c) { if (c.len >= minCol) c.px.forEach(whiten); });
    }
    for (i = 0; i < n; i++) ink[i] = a[i * 4] < 128 ? 1 : 0;
    return ink;
  }

  function otsuThreshold(a, n) {
    var hist = new Uint32Array(256);
    var i, sum = 0;
    for (i = 0; i < n; i++) hist[a[i * 4]]++;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = 0, cut = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = n - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; cut = i + 1; }
    }
    return cut;
  }

  // Scales the preprocessed image so text lines are ~targetLine px tall.
  function buildOcrInput(pre, targetLine) {
    var src = pre.canvas;
    var longSide = Math.max(src.width, src.height);
    var scale;
    if (pre.lineHeight) scale = targetLine / pre.lineHeight;
    else scale = longSide < OCR_MIN_SIDE ? OCR_MIN_SIDE / longSide : 1;
    scale = Math.max(0.25, Math.min(OCR_MAX_UPSCALE, scale, OCR_MAX_SIDE / longSide));
    var sw = Math.max(1, Math.round(src.width * scale));
    var sh = Math.max(1, Math.round(src.height * scale));
    // White margin: Tesseract drops glyphs that touch the image edge.
    var pad = Math.round(Math.max(sw, sh) * 0.04) + 10;
    var canvas = document.createElement('canvas');
    canvas.width = sw + pad * 2;
    canvas.height = sh + pad * 2;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, pad, pad, sw, sh);
    return canvas;
  }

  // Median height of ink row-runs (horizontal projection). Runs far shorter
  // than the tallest are Thai upper/lower marks split off by a gap, ignored.
  function measureOcrLineHeight(mask, w, h) {
    var minInk = Math.max(2, Math.round(w * 0.002));
    var runs = [];
    var start = -1;
    for (var y = 0; y <= h; y++) {
      var ink = 0;
      if (y < h) {
        for (var x = 0, p = y * w; x < w; x++, p++) if (mask[p]) ink++;
      }
      if (ink >= minInk) { if (start < 0) start = y; }
      else if (start >= 0) { runs.push(y - start); start = -1; }
    }
    if (!runs.length) return 0;
    var tallest = Math.max.apply(null, runs);
    var lines = runs.filter(function (r) { return r >= tallest * 0.4; }).sort(function (x, y) { return x - y; });
    var mid = lines[Math.floor(lines.length / 2)];
    return mid >= 6 ? mid : 0;
  }

  // Re-runs short text at other sizes and keeps the most confident read.
  async function recognizeOcr(worker, file) {
    var pre = await preprocessOcrImage(file);
    var best = null;
    for (var i = 0; i < OCR_LINE_TARGETS.length; i++) {
      var result = await worker.recognize(buildOcrInput(pre, OCR_LINE_TARGETS[i]));
      if (!best || result.data.confidence > best.data.confidence) best = result;
      if (!pre.lineHeight) break;
      if (best.data.confidence >= OCR_RETRY_BELOW_CONF) break;
      if ((best.data.text || '').length > OCR_RETRY_MAX_CHARS) break;
    }
    return best;
  }

  // Maps each pixel to its color distance from the dominant background color,
  // so colored text (red on white, white on red, outlined/shadowed titles)
  // becomes dark-on-light regardless of luminance. Returns false when no single
  // background color dominates (photos), leaving the pixels untouched.
  function toOcrBackgroundDistance(a) {
    var n = a.length / 4;
    var buckets = new Uint32Array(4096);
    var i;
    for (i = 0; i < a.length; i += 4) {
      buckets[((a[i] >> 4) << 8) | ((a[i + 1] >> 4) << 4) | (a[i + 2] >> 4)]++;
    }
    var top = 0;
    for (i = 1; i < 4096; i++) if (buckets[i] > buckets[top]) top = i;
    if (buckets[top] < n * 0.2) return false;

    var sr = 0, sg = 0, sb = 0;
    for (i = 0; i < a.length; i += 4) {
      if ((((a[i] >> 4) << 8) | ((a[i + 1] >> 4) << 4) | (a[i + 2] >> 4)) !== top) continue;
      sr += a[i]; sg += a[i + 1]; sb += a[i + 2];
    }
    var br = sr / buckets[top], bg = sg / buckets[top], bb = sb / buckets[top];

    var dist = new Uint16Array(n);
    var hist = new Uint32Array(442);
    var inkBuckets = new Uint32Array(4096);
    for (i = 0; i < n; i++) {
      var p = i * 4;
      var dr = a[p] - br, dg = a[p + 1] - bg, db = a[p + 2] - bb;
      var d = Math.round(Math.sqrt(dr * dr + dg * dg + db * db));
      dist[i] = d;
      if (d > 120) inkBuckets[((a[p] >> 4) << 8) | ((a[p + 1] >> 4) << 4) | (a[p + 2] >> 4)]++;
    }
    // Colored text with a gray drop shadow: the shadow merges glyphs (มา -> มูก),
    // so mid-gray pixels are treated as background. Near-black text is kept.
    var inkTop = 0;
    for (i = 1; i < 4096; i++) if (inkBuckets[i] > inkBuckets[inkTop]) inkTop = i;
    var ir = (inkTop >> 8) << 4, ig = ((inkTop >> 4) & 15) << 4, ib = (inkTop & 15) << 4;
    var colorInk = inkBuckets[inkTop] > 0 && Math.max(ir, ig, ib) - Math.min(ir, ig, ib) >= 96;
    for (i = 0; i < n; i++) {
      if (colorInk) {
        var q0 = i * 4;
        var mx = Math.max(a[q0], a[q0 + 1], a[q0 + 2]), mn = Math.min(a[q0], a[q0 + 1], a[q0 + 2]);
        if (mx - mn < 24 && mn >= 80) dist[i] = 0;
      }
      hist[dist[i]]++;
    }
    // Stretch so the strongest ink hits black; floor keeps JPEG noise light.
    var target = n * 0.995, acc = 0, high = 0;
    for (i = 0; i < 442; i++) { acc += hist[i]; if (acc >= target) { high = i; break; } }
    var k = 255 / Math.max(high, 60);
    for (i = 0; i < n; i++) {
      var v = 255 - Math.min(255, dist[i] * k);
      var q = i * 4;
      a[q] = v; a[q + 1] = v; a[q + 2] = v;
    }
    return true;
  }

  // Grayscale, inverted when the image is mostly dark (dark-mode screenshots):
  // Tesseract is trained on dark text over a light background.
  function toOcrGrayscale(a) {
    var total = 0;
    for (var i = 0; i < a.length; i += 4) {
      var l = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
      a[i] = l;
      total += l;
    }
    var invert = total / (a.length / 4) < 110;
    for (var j = 0; j < a.length; j += 4) {
      var v = invert ? 255 - a[j] : a[j];
      a[j] = v; a[j + 1] = v; a[j + 2] = v;
    }
  }

  // Line-leading bullets (•, ▪, ●) are usually read as the Thai digit ๑ or ๐;
  // only rewritten when several lines share it, so a real "๑ มกราคม" stays.
  var OCR_BULLET_RE = /^[ \t]*[๑๐●▪][ \t]+(?=\S)/gm;
  function cleanOcrText(text) {
    var bullets = text.match(OCR_BULLET_RE);
    if (bullets && bullets.length >= 2) text = text.replace(OCR_BULLET_RE, '• ');
    return fixOcrLatinLookalikes(text)
      // Sara am is often read as nikhahit + sara aa (บํารุง), which breaks search/copy.
      .replace(/([่-๋]?)ํ([่-๋]?)า/g, '$1$2ำ')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // Latin c / e inside letter-digit runs (hashes, IDs, codes) are often read
  // as ¢ / €; real prices like "50¢" or "€100" have no letter/digit on both sides.
  function fixOcrLatinLookalikes(text) {
    return text
      .replace(/c¢|¢c/g, 'c') // the same glyph read twice
      .replace(/(?<=[0-9A-Za-z])¢(?=[0-9A-Za-z])|¢(?=[A-Za-z])/g, 'c')
      .replace(/(?<=[0-9A-Za-z])€(?=[0-9A-Za-z])|€(?=[A-Za-z])/g, 'e');
  }

  var OCR_STAGE_LABELS = {
    'loading tesseract core': 'กำลังโหลดตัวอ่านข้อความ',
    'initializing tesseract': 'กำลังเตรียมตัวอ่านข้อความ',
    'loading language traineddata': 'กำลังโหลดข้อมูลภาษา',
    'initializing api': 'กำลังเตรียมข้อมูลภาษา',
    'recognizing text': 'กำลังอ่านข้อความ'
  };

  function initOcrView() {
    var state = { file: null, thumbUrl: null, busy: false };

    var $dropzone = $('#ocr-dropzone');
    var $fileInput = $('#ocr-file-input');
    var $uploadError = $('#ocr-upload-error');
    var $imagePane = $('#ocr-image-pane');
    var $imageActions = $('#ocr-image-actions');
    var $docThumb = $('#ocr-doc-thumb');
    var $docName = $('#ocr-doc-name');
    var $docMeta = $('#ocr-doc-meta');
    var $btnRun = $('#btn-ocr-run');
    var $progress = $('#ocr-progress');
    var $statusEl = $('#ocr-status');
    var $output = $('#ocr-output');
    var $outputCount = $('#ocr-output-count');
    var $imgViewer = $('#ocr-img-viewer');
    var $imgFull = $('#ocr-img-full');
    var $textViewer = $('#ocr-text-viewer');
    var $textFull = $('#ocr-text-full');
    var $textFullCount = $('#ocr-text-full-count');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function setBusy(busy) {
      state.busy = busy;
      $btnRun.prop('disabled', busy || !state.file);
      $btnRun.toggleClass('busy', busy);
      $btnRun.find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
      $progress.toggleClass('hidden', !busy);
      $progress.find('.progress-fill').css('width', '0%');
    }
    function updateCount() {
      var label = $output.val().length.toLocaleString() + ' ตัวอักษร';
      $outputCount.text(label);
      $textFullCount.text(label);
    }
    function showUploadError(msg) {
      // The dropzone (and its error line) is hidden while an image is loaded.
      if (msg && state.file) setStatus(msg, 'bad');
      else $uploadError.text(msg || '');
    }
    function clearFile() {
      if (state.thumbUrl) URL.revokeObjectURL(state.thumbUrl);
      state.file = null;
      state.thumbUrl = null;
      $docThumb.removeAttr('src').css('display', 'none');
      $imageActions.css('display', 'none');
      $dropzone.css('display', '');
      $docName.text('ยังไม่ได้เลือกรูป');
      $docMeta.text('—');
      $btnRun.prop('disabled', true);
      $output.val('');
      updateCount();
      setStatus('', 'neutral');
    }

    function handleFile(file) {
      var okType = /^image\/(jpeg|png|webp|bmp|gif)$/i.test(file.type) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name || '');
      if (!okType) { showUploadError('รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WEBP, BMP หรือ GIF'); return; }
      if (file.size > OCR_MAX_BYTES) { showUploadError('ไฟล์ใหญ่เกิน 30 MB'); return; }
      showUploadError('');
      clearFile();
      state.file = file;
      state.thumbUrl = URL.createObjectURL(file);
      $docThumb.attr('src', state.thumbUrl).css('display', '');
      $docName.text(file.name || 'รูปที่วาง');
      $docMeta.text(formatSize(file.size));
      $dropzone.css('display', 'none');
      $imageActions.css('display', '');
      $btnRun.prop('disabled', false);
      var img = new Image();
      img.onload = function () {
        if (state.file === file) $docMeta.text(img.naturalWidth + ' × ' + img.naturalHeight + ' px · ' + formatSize(file.size));
      };
      img.src = state.thumbUrl;
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    // Bound on the pane, not the dropzone inside it: the dropzone is swapped
    // for the preview once an image is loaded, and both accept a dropped file.
    $imagePane.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $imagePane.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $imagePane.on('drop', function (e) {
      if (state.busy) return;
      var dt = e.originalEvent.dataTransfer;
      var f = dt && dt.files && dt.files[0];
      if (f) handleFile(f);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $('#ocr-doc-replace').on('click', function () {
      if (!state.busy) $fileInput.trigger('click');
    });
    // Paste an image from the clipboard while this view is open.
    $(document).on('paste', function (e) {
      if ($viewOcr.attr('hidden') !== undefined || state.busy) return;
      if (!$textViewer.attr('hidden')) return; // editing text full screen
      var items = (e.originalEvent.clipboardData && e.originalEvent.clipboardData.items) || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
          var blob = items[i].getAsFile();
          if (!blob) continue;
          e.preventDefault();
          var ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
          handleFile(new File([blob], 'pasted-image-' + fileTimestamp(new Date()) + '.' + ext, { type: blob.type }));
          return;
        }
      }
    });
    $('#ocr-doc-clear').on('click', function () {
      clearFile();
      showUploadError('');
    });
    $output.on('input', updateCount);

    // ----- Full-screen viewers -----
    // The text viewer edits a copy that is mirrored back into #ocr-output on
    // every keystroke, so closing it (or the Esc key) never loses an edit.
    function openImgViewer() {
      if (!state.thumbUrl) return;
      $imgFull.attr('src', state.thumbUrl);
      $imgViewer.removeAttr('hidden');
    }
    function closeImgViewer() {
      $imgViewer.attr('hidden', true);
      $imgFull.removeAttr('src');
    }
    function openTextViewer() {
      $textFull.val($output.val());
      updateCount();
      $textViewer.removeAttr('hidden');
      $textFull.trigger('focus');
    }
    function closeTextViewer() {
      $textViewer.attr('hidden', true);
      $output.trigger('focus');
    }

    $docThumb.on('click', openImgViewer);
    $('#btn-ocr-img-expand').on('click', openImgViewer);
    $('#btn-ocr-img-viewer-close').on('click', closeImgViewer);
    // The image fills the whole overlay, so any click outside the close button closes it.
    $imgViewer.on('click', function (e) {
      if (!$(e.target).closest('#btn-ocr-img-viewer-close').length) closeImgViewer();
    });

    $('#btn-ocr-text-expand').on('click', openTextViewer);
    $('#btn-ocr-text-viewer-close').on('click', closeTextViewer);
    $textFull.on('input', function () {
      $output.val($textFull.val());
      updateCount();
    });
    // The status line sits behind the overlay, so this button reports in place.
    var $btnCopyFull = $('#btn-ocr-text-copy-full');
    var copyFullTimer = null;
    $btnCopyFull.on('click', async function () {
      var text = $textFull.val();
      if (!text) return;
      var ok = true;
      try {
        await navigator.clipboard.writeText(text);
      } catch (err) {
        ok = false;
        $textFull.trigger('select');
      }
      $btnCopyFull.find('span').remove();
      $btnCopyFull.append($('<span>').text(ok ? 'คัดลอกแล้ว' : 'กด Ctrl+C'));
      clearTimeout(copyFullTimer);
      copyFullTimer = setTimeout(function () {
        $btnCopyFull.find('span').remove();
        $btnCopyFull.append($('<span>').text('คัดลอก'));
      }, 1600);
    });

    $('#btn-ocr-back').on('click', function () {
      $imgViewer.attr('hidden', true);
      $textViewer.attr('hidden', true);
    });

    $(document).on('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$imgViewer.attr('hidden')) closeImgViewer();
      else if (!$textViewer.attr('hidden')) closeTextViewer();
    });

    $btnRun.on('click', async function () {
      if (!state.file) return;
      setBusy(true);
      setStatus('กำลังโหลดตัวอ่านข้อความ (ครั้งแรกใช้เวลาสักครู่)…', 'neutral');
      ocrProgressHandler = function (m) {
        var label = OCR_STAGE_LABELS[m.status];
        if (!label) return;
        var pct = Math.round((m.progress || 0) * 100);
        $progress.find('.progress-fill').css('width', (m.status === 'recognizing text' ? pct : 0) + '%');
        setStatus(label + (m.status === 'recognizing text' ? ' ' + pct + '%' : '…'), 'neutral');
      };
      try {
        var worker = await getOcrWorker();
        var result = await recognizeOcr(worker, state.file);
        var text = cleanOcrText(result.data.text || '');
        $output.val(text);
        updateCount();
        if (!text) setStatus('ไม่พบข้อความในภาพ', 'bad');
        else setStatus('อ่านข้อความเสร็จแล้ว (ความมั่นใจ ' + Math.round(result.data.confidence || 0) + '%)', 'good');
      } catch (err) {
        console.error(err);
        if (ocrWorker) { ocrWorker.terminate(); ocrWorker = null; }
        setStatus((err && err.message) || 'อ่านข้อความไม่สำเร็จ', 'bad');
      } finally {
        ocrProgressHandler = null;
        setBusy(false);
      }
    });

    $('#btn-ocr-copy').on('click', async function () {
      var text = $output.val();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอกแล้ว', 'good');
      } catch (err) {
        $output.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C', 'bad');
      }
    });

    $('#btn-ocr-download').on('click', async function () {
      var text = $output.val();
      if (!text || !state.file) return;
      var name = state.file.name || 'image';
      var dotIdx = name.lastIndexOf('.');
      var baseName = (dotIdx > 0 ? name.slice(0, dotIdx) : name) + '-ocr';
      try {
        var res = await deliverFiles([{ name: baseName + '.txt', blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }], baseName);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    });
  }

  // ---------- Image compress (lossless) ----------
  // Output pixels are identical to the input. Nothing goes through canvas
  // (lossy for JPEG/WebP, and premultiplied alpha / color management can
  // change PNG pixels). Savings come from:
  //   - dropping metadata (EXIF, XMP, text, thumbnails, trailing data),
  //   - re-packing PNG pixels (smaller color type/bit depth, per-row filters).
  var COMPRESS_MAX_BYTES = 50 * 1024 * 1024;
  var COMPRESS_MAX_FILES = 30;
  var COMPRESS_MAX_PIXELS = 36 * 1000 * 1000; // RGBA buffer ~144 MB
  var COMPRESS_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

  function readU32BE(b, i) { return b[i] * 16777216 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }
  function writeU32BE(b, i, v) { b[i] = v >>> 24; b[i + 1] = (v >>> 16) & 255; b[i + 2] = (v >>> 8) & 255; b[i + 3] = v & 255; }
  function readU32LE(b, i) { return b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + b[i + 3] * 16777216; }
  function writeU32LE(b, i, v) { b[i] = v & 255; b[i + 1] = (v >>> 8) & 255; b[i + 2] = (v >>> 16) & 255; b[i + 3] = v >>> 24; }
  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var pos = 0;
    for (var j = 0; j < parts.length; j++) { out.set(parts[j], pos); pos += parts[j].length; }
    return out;
  }
  function bytesStartWith(b, pos, str) {
    if (pos + str.length > b.length) return false;
    for (var i = 0; i < str.length; i++) if (b[pos + i] !== str.charCodeAt(i)) return false;
    return true;
  }
  function sniffImageKind(b) {
    if (b.length >= 8 && b[0] === 0x89 && bytesStartWith(b, 1, 'PNG\r\n\x1a\n')) return 'png';
    if (b.length >= 4 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
    if (b.length >= 12 && bytesStartWith(b, 0, 'RIFF') && bytesStartWith(b, 8, 'WEBP')) return 'webp';
    return null;
  }

  // EXIF orientation from a TIFF block (bytes start at "II"/"MM"); 0 if absent.
  function readTiffOrientation(b, start, end) {
    if (start + 8 > end) return 0;
    var le;
    if (b[start] === 0x49 && b[start + 1] === 0x49) le = true;
    else if (b[start] === 0x4D && b[start + 1] === 0x4D) le = false;
    else return 0;
    function u16(i) { return le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]; }
    function u32(i) { return le ? readU32LE(b, i) : readU32BE(b, i); }
    var ifd = start + u32(start + 4);
    if (ifd + 2 > end) return 0;
    var count = u16(ifd);
    for (var k = 0; k < count; k++) {
      var e = ifd + 2 + k * 12;
      if (e + 12 > end) return 0;
      if (u16(e) === 0x0112) return u16(e + 8);
    }
    return 0;
  }
  function exifOrientation(b, start, end) {
    if (bytesStartWith(b, start, 'Exif\0\0')) start += 6;
    return readTiffOrientation(b, start, end);
  }

  // ----- JPEG: keep coding segments + JFIF/ICC/Adobe, drop the rest -----
  function jpegOrientationSegment(orientation) {
    // APP1 "Exif" with a single big-endian IFD0 entry: Orientation (SHORT).
    var seg = new Uint8Array(36);
    seg.set([0xFF, 0xE1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x4D, 0x4D, 0x00, 0x2A, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation & 255, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00]);
    return seg;
  }
  function optimizeJpeg(b) {
    var head = [b.subarray(0, 2)];
    var body = [];
    var orientation = 0;
    var pos = 2;
    var sawEoi = false;
    while (pos + 2 <= b.length) {
      if (b[pos] !== 0xFF) return null;
      var marker = b[pos + 1];
      if (marker === 0xFF) { pos++; continue; } // fill byte
      if (marker === 0xD9) { body.push(b.subarray(pos, pos + 2)); sawEoi = true; break; }
      if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { body.push(b.subarray(pos, pos + 2)); pos += 2; continue; }
      if (pos + 4 > b.length) return null;
      var len = (b[pos + 2] << 8) | b[pos + 3];
      var segEnd = pos + 2 + len;
      if (len < 2 || segEnd > b.length) return null;
      var dataStart = pos + 4;
      if (marker === 0xDA) {
        // Entropy-coded data runs until the next real marker.
        var i = segEnd;
        while (i < b.length) {
          if (b[i] !== 0xFF) { i++; continue; }
          var n = b[i + 1];
          if (n === 0x00 || (n >= 0xD0 && n <= 0xD7)) { i += 2; continue; }
          if (n === 0xFF) { i++; continue; }
          break;
        }
        body.push(b.subarray(pos, i));
        pos = i;
        continue;
      }
      var keep;
      if (marker === 0xE0) keep = bytesStartWith(b, dataStart, 'JFIF\0');
      else if (marker === 0xE1) {
        keep = false;
        if (bytesStartWith(b, dataStart, 'Exif\0\0')) orientation = exifOrientation(b, dataStart, segEnd) || orientation;
      } else if (marker === 0xE2) keep = bytesStartWith(b, dataStart, 'ICC_PROFILE\0');
      else if (marker === 0xEE) keep = bytesStartWith(b, dataStart, 'Adobe');
      else if ((marker >= 0xE3 && marker <= 0xEF) || marker === 0xFE) keep = false;
      else keep = true;
      if (keep) {
        // JFIF must stay first; everything else keeps its original order.
        if (marker === 0xE0 && !body.length) head.push(b.subarray(pos, segEnd));
        else body.push(b.subarray(pos, segEnd));
      }
      pos = segEnd;
    }
    if (!sawEoi) return null; // truncated or unknown layout: leave untouched
    // Rotation only lives in EXIF; keep it so the image still displays upright.
    if (orientation > 1 && orientation <= 8) head.push(jpegOrientationSegment(orientation));
    return concatBytes(head.concat(body));
  }

  // ----- WebP: drop EXIF/XMP chunks and clear their VP8X flags -----
  function optimizeWebp(b) {
    var riffEnd = Math.min(b.length, 8 + readU32LE(b, 4));
    var parts = [];
    var pos = 12;
    var vp8x = null;
    var changed = false;
    while (pos + 8 <= riffEnd) {
      var size = readU32LE(b, pos + 4);
      var end = pos + 8 + size + (size & 1);
      if (pos + 8 + size > riffEnd) return null;
      end = Math.min(end, riffEnd);
      var type = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
      var drop = false;
      if (type === 'XMP ') drop = true;
      else if (type === 'EXIF') {
        var o = exifOrientation(b, pos + 8, pos + 8 + size);
        drop = !(o > 1 && o <= 8);
      }
      if (drop) changed = true;
      else {
        var chunk = b.slice(pos, end);
        if (type === 'VP8X' && size >= 10) vp8x = chunk;
        parts.push(chunk);
      }
      pos = end;
    }
    if (!changed && riffEnd === b.length) return null;
    if (vp8x) {
      var hasExif = parts.some(function (c) { return bytesStartWith(c, 0, 'EXIF'); });
      vp8x[8] &= ~0x04; // XMP
      if (!hasExif) vp8x[8] &= ~0x08;
    }
    var header = new Uint8Array(12);
    header.set(b.subarray(0, 12));
    var out = concatBytes([header].concat(parts));
    writeU32LE(out, 4, out.length - 8);
    return out;
  }

  // ----- PNG -----
  var PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  // Ancillary chunks that affect how pixels are shown (color, gamma, DPI, animation).
  var PNG_KEEP = { gAMA: 1, cHRM: 1, sRGB: 1, iCCP: 1, cICP: 1, mDCv: 1, cLLI: 1, sBIT: 1, pHYs: 1, tRNS: 1, acTL: 1, fcTL: 1, fdAT: 1 };

  function parsePngChunks(b) {
    var chunks = [];
    var pos = 8;
    while (pos + 12 <= b.length) {
      var len = readU32BE(b, pos);
      if (pos + 12 + len > b.length) return null;
      var type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
      chunks.push({ type: type, data: b.subarray(pos + 8, pos + 8 + len), raw: b.subarray(pos, pos + 12 + len) });
      pos += 12 + len;
      if (type === 'IEND') break;
    }
    if (!chunks.length || chunks[0].type !== 'IHDR' || chunks[0].data.length !== 13) return null;
    if (chunks[chunks.length - 1].type !== 'IEND') return null;
    return chunks;
  }
  function pngChunk(type, data) {
    var out = new Uint8Array(12 + data.length);
    writeU32BE(out, 0, data.length);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    writeU32BE(out, 8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  }
  function isCriticalChunk(type) { return type.charCodeAt(0) < 97; }
  function keepPngChunk(c) {
    if (isCriticalChunk(c.type) || PNG_KEEP[c.type]) return true;
    if (c.type === 'eXIf') {
      var o = readTiffOrientation(c.data, 0, c.data.length);
      return o > 1 && o <= 8;
    }
    return false;
  }

  async function streamThrough(bytes, transform) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
  }
  // Inflate with a hard output cap, so a hostile IDAT can't balloon memory.
  async function inflateZlibLimited(bytes, maxOut) {
    var reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    var out = new Uint8Array(maxOut);
    var n = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      if (n + r.value.length > maxOut) { await reader.cancel(); throw new Error('png_data_too_large'); }
      out.set(r.value, n);
      n += r.value.length;
    }
    return n === maxOut ? out : out.subarray(0, n);
  }

  var PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  function pngLayout(w, depth, ct) {
    var bits = PNG_CHANNELS[ct] * depth;
    return { rowBytes: Math.ceil(w * bits / 8), bpp: Math.max(1, bits >> 3) };
  }
  function pngDecodeInfo(ihdr) {
    return { w: readU32BE(ihdr, 0), h: readU32BE(ihdr, 4), depth: ihdr[8], ct: ihdr[9], interlace: ihdr[12] };
  }
  function paeth(a, b, c) {
    var p = a + b - c;
    var pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  }
  function pngUnfilter(raw, h, rowBytes, bpp) {
    var px = new Uint8Array(h * rowBytes);
    for (var y = 0; y < h; y++) {
      var f = raw[y * (rowBytes + 1)];
      var src = y * (rowBytes + 1) + 1;
      var dst = y * rowBytes;
      var up = dst - rowBytes;
      for (var i = 0; i < rowBytes; i++) {
        var a = i >= bpp ? px[dst + i - bpp] : 0;
        var b = y > 0 ? px[up + i] : 0;
        var x = raw[src + i];
        if (f === 0) px[dst + i] = x;
        else if (f === 1) px[dst + i] = (x + a) & 255;
        else if (f === 2) px[dst + i] = (x + b) & 255;
        else if (f === 3) px[dst + i] = (x + ((a + b) >> 1)) & 255;
        else if (f === 4) px[dst + i] = (x + paeth(a, b, (i >= bpp && y > 0) ? px[up + i - bpp] : 0)) & 255;
        else throw new Error('png_bad_filter');
      }
    }
    return px;
  }
  // Unpacks 8-bit-or-less PNG scanlines into RGBA8 (a Uint32Array view).
  function pngToRgba(info, raw, plte, trns) {
    var w = info.w, h = info.h, depth = info.depth, ct = info.ct;
    var lay = pngLayout(w, depth, ct);
    if (raw.length !== h * (lay.rowBytes + 1)) throw new Error('png_bad_size');
    var px = pngUnfilter(raw, h, lay.rowBytes, lay.bpp);
    var rgba = new Uint8Array(w * h * 4);
    var maxv = (1 << depth) - 1;
    var scale = 255 / maxv;
    var tGray = -1, tR = -1, tG = -1, tB = -1;
    if (trns && ct === 0 && trns.length >= 2) tGray = (trns[0] << 8) | trns[1];
    if (trns && ct === 2 && trns.length >= 6) { tR = (trns[0] << 8) | trns[1]; tG = (trns[2] << 8) | trns[3]; tB = (trns[4] << 8) | trns[5]; }
    var palCount = plte ? Math.floor(plte.length / 3) : 0;
    var o = 0;
    for (var y = 0; y < h; y++) {
      var row = y * lay.rowBytes;
      for (var x = 0; x < w; x++, o += 4) {
        var r, g, b, a = 255;
        if (depth < 8) {
          var bit = x * depth;
          var s = (px[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & maxv;
          if (ct === 3) {
            if (s >= palCount) throw new Error('png_bad_index');
            r = plte[s * 3]; g = plte[s * 3 + 1]; b = plte[s * 3 + 2];
            if (trns && s < trns.length) a = trns[s];
          } else {
            r = g = b = s * scale;
            if (s === tGray) a = 0;
          }
        } else {
          var p = row + x * PNG_CHANNELS[ct];
          if (ct === 0) { r = g = b = px[p]; if (px[p] === tGray) a = 0; }
          else if (ct === 2) { r = px[p]; g = px[p + 1]; b = px[p + 2]; if (r === tR && g === tG && b === tB) a = 0; }
          else if (ct === 3) {
            var idx = px[p];
            if (idx >= palCount) throw new Error('png_bad_index');
            r = plte[idx * 3]; g = plte[idx * 3 + 1]; b = plte[idx * 3 + 2];
            if (trns && idx < trns.length) a = trns[idx];
          }
          else if (ct === 4) { r = g = b = px[p]; a = px[p + 1]; }
          else { r = px[p]; g = px[p + 1]; b = px[p + 2]; a = px[p + 3]; }
        }
        rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = a;
      }
    }
    return new Uint32Array(rgba.buffer);
  }

  // Per-row filter choice by minimum sum of absolute differences (libpng heuristic).
  function pngFilterRows(lines, h, rowBytes, bpp, adaptive) {
    var out = new Uint8Array(h * (rowBytes + 1));
    var tmp = [null, new Uint8Array(rowBytes), new Uint8Array(rowBytes), new Uint8Array(rowBytes), new Uint8Array(rowBytes)];
    for (var y = 0; y < h; y++) {
      var cur = y * rowBytes;
      var o = y * (rowBytes + 1);
      if (!adaptive) { out.set(lines.subarray(cur, cur + rowBytes), o + 1); continue; }
      var up = cur - rowBytes;
      var sums = [0, 0, 0, 0, 0];
      for (var i = 0; i < rowBytes; i++) {
        var x = lines[cur + i];
        var a = i >= bpp ? lines[cur + i - bpp] : 0;
        var b = y > 0 ? lines[up + i] : 0;
        var c = (i >= bpp && y > 0) ? lines[up + i - bpp] : 0;
        var v1 = (x - a) & 255, v2 = (x - b) & 255, v3 = (x - ((a + b) >> 1)) & 255, v4 = (x - paeth(a, b, c)) & 255;
        tmp[1][i] = v1; tmp[2][i] = v2; tmp[3][i] = v3; tmp[4][i] = v4;
        sums[0] += x < 128 ? x : 256 - x;
        sums[1] += v1 < 128 ? v1 : 256 - v1;
        sums[2] += v2 < 128 ? v2 : 256 - v2;
        sums[3] += v3 < 128 ? v3 : 256 - v3;
        sums[4] += v4 < 128 ? v4 : 256 - v4;
      }
      var best = 0;
      for (var f = 1; f < 5; f++) if (sums[f] < sums[best]) best = f;
      out[o] = best;
      out.set(best === 0 ? lines.subarray(cur, cur + rowBytes) : tmp[best], o + 1);
    }
    return out;
  }

  // Packs RGBA pixels into the given color type / bit depth.
  function pngPack(u32, w, h, fmt) {
    var lay = pngLayout(w, fmt.depth, fmt.ct);
    var lines = new Uint8Array(h * lay.rowBytes);
    var depth = fmt.depth;
    var step = 255 / ((1 << depth) - 1);
    for (var y = 0; y < h; y++) {
      var row = y * lay.rowBytes;
      for (var x = 0; x < w; x++) {
        var v = u32[y * w + x];
        var r = v & 255, g = (v >>> 8) & 255, b = (v >>> 16) & 255, a = v >>> 24;
        if (depth < 8) {
          var s = fmt.ct === 3 ? fmt.index.get(v) : r / step;
          var bit = x * depth;
          lines[row + (bit >> 3)] |= s << (8 - depth - (bit & 7));
          continue;
        }
        var p = row + x * PNG_CHANNELS[fmt.ct];
        if (fmt.ct === 0) lines[p] = r;
        else if (fmt.ct === 3) lines[p] = fmt.index.get(v);
        else if (fmt.ct === 4) { lines[p] = r; lines[p + 1] = a; }
        else if (fmt.ct === 2) { lines[p] = r; lines[p + 1] = g; lines[p + 2] = b; }
        else { lines[p] = r; lines[p + 1] = g; lines[p + 2] = b; lines[p + 3] = a; }
      }
    }
    return { lines: lines, rowBytes: lay.rowBytes, bpp: lay.bpp };
  }

  // Smallest lossless formats worth trying for these pixels.
  function pngCandidateFormats(u32, origCt, hasIcc) {
    var opaque = true, gray = true, overflow = false;
    var colors = new Map();
    var graySeen = new Uint8Array(256);
    var last = -1;
    for (var i = 0; i < u32.length; i++) {
      var v = u32[i];
      if (v === last) continue;
      last = v;
      var r = v & 255;
      if ((v >>> 24) !== 255) opaque = false;
      if (r !== ((v >>> 8) & 255) || r !== ((v >>> 16) & 255)) gray = false;
      else graySeen[r] = 1;
      if (!overflow && !colors.has(v)) {
        if (colors.size >= 256) overflow = true; else colors.set(v, 0);
      }
    }
    // An ICC profile is tied to gray vs color, so don't cross that line when one is present.
    var origGray = origCt === 0 || origCt === 4;
    var grayOk = gray && (!hasIcc || origGray);
    var colorOk = !hasIcc || !origGray;
    var out = [];
    if (grayOk) {
      if (opaque) {
        var depth = 8;
        [1, 2, 4].some(function (d) {
          var step = 255 / ((1 << d) - 1);
          for (var g = 0; g < 256; g++) if (graySeen[g] && g % step) return false;
          depth = d;
          return true;
        });
        out.push({ ct: 0, depth: depth, adaptive: depth === 8 });
      } else {
        out.push({ ct: 4, depth: 8, adaptive: true });
      }
    }
    if (colorOk && !overflow) {
      // Semi-transparent entries first so tRNS can stop early.
      var list = Array.from(colors.keys()).sort(function (a, b) { return (a >>> 24 === 255) - (b >>> 24 === 255); });
      var index = new Map();
      var plte = new Uint8Array(list.length * 3);
      var trnsLen = 0;
      list.forEach(function (v, k) {
        index.set(v, k);
        plte[k * 3] = v & 255; plte[k * 3 + 1] = (v >>> 8) & 255; plte[k * 3 + 2] = (v >>> 16) & 255;
        if ((v >>> 24) !== 255) trnsLen = k + 1;
      });
      var trns = new Uint8Array(trnsLen);
      for (var t = 0; t < trnsLen; t++) trns[t] = list[t] >>> 24;
      var n = list.length;
      out.push({ ct: 3, depth: n <= 2 ? 1 : n <= 4 ? 2 : n <= 16 ? 4 : 8, adaptive: false, index: index, plte: plte, trns: trns });
    }
    if (colorOk && !grayOk) out.push({ ct: opaque ? 2 : 6, depth: 8, adaptive: true });
    return out;
  }

  function pngAssemble(ihdr, ancillary, idat, fmt) {
    var parts = [PNG_SIGNATURE, pngChunk('IHDR', ihdr)].concat(ancillary);
    if (fmt && fmt.plte) parts.push(pngChunk('PLTE', fmt.plte));
    if (fmt && fmt.trns && fmt.trns.length) parts.push(pngChunk('tRNS', fmt.trns));
    parts.push(pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0)));
    return concatBytes(parts);
  }

  // Encodes RGBA pixels in each candidate format; returns the smallest PNG
  // that beats `best` and decodes back to exactly `u32`.
  async function pngEncodeBest(u32, info, chunks, best) {
    var types = chunks.map(function (c) { return c.type; });
    var hasIcc = types.indexOf('iCCP') !== -1;
    var formats = pngCandidateFormats(u32, info.ct, hasIcc);
    for (var i = 0; i < formats.length; i++) {
      var fmt = formats[i];
      var packed = pngPack(u32, info.w, info.h, fmt);
      var filtered = pngFilterRows(packed.lines, info.h, packed.rowBytes, packed.bpp, fmt.adaptive);
      packed = null;
      var idat = await streamThrough(filtered, new CompressionStream('deflate'));
      filtered = null;
      var ihdr = new Uint8Array(13);
      ihdr.set(chunks[0].data);
      ihdr[8] = fmt.depth;
      ihdr[9] = fmt.ct;
      ihdr[12] = 0; // never interlaced
      var sameType = fmt.ct === info.ct && fmt.depth === info.depth;
      // PLTE/tRNS are rebuilt; sBIT's layout depends on the color type.
      var ancillary = chunks.filter(function (c) {
        return keepPngChunk(c) && !isCriticalChunk(c.type) && c.type !== 'tRNS' && (sameType || c.type !== 'sBIT');
      }).map(function (c) { return c.raw; });
      var candidate = pngAssemble(ihdr, ancillary, idat, fmt);
      if (candidate.length >= best.length) continue;
      // Decode the result again and require an exact pixel match.
      var check = pngToRgba(pngDecodeInfo(ihdr),
        await inflateZlibLimited(idat, info.h * (pngLayout(info.w, fmt.depth, fmt.ct).rowBytes + 1)),
        fmt.plte || null, fmt.trns && fmt.trns.length ? fmt.trns : null);
      var same = check.length === u32.length;
      for (var k = 0; same && k < u32.length; k++) if (check[k] !== u32[k]) same = false;
      if (same) best = candidate;
      else console.warn('PNG repack mismatch, candidate dropped');
    }
    return best;
  }

  // Browser decode, used only by the lossy mode (16-bit, interlaced, etc.).
  async function decodeImageRgba(blob) {
    var bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    try {
      if (bmp.width * bmp.height > COMPRESS_MAX_PIXELS) throw new Error('รูปใหญ่เกินไป (เกิน 36 ล้านพิกเซล)');
      var canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      var data = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      return { w: bmp.width, h: bmp.height, u32: new Uint32Array(data.buffer, data.byteOffset, data.length >> 2) };
    } finally {
      bmp.close();
    }
  }

  // pngquant-style lossy step: median-cut palette (<=256 colors) plus
  // Floyd-Steinberg dithering, so gradients don't band.
  var QUANT_DITHER = 0.85; // <1 keeps noise (and file size) down
  function quantizeRgba(u32, w, h) {
    var HB = 1 << 19; // 5-bit RGB + 4-bit alpha histogram buckets
    var cnt = new Uint32Array(HB);
    var sr = new Float64Array(HB), sg = new Float64Array(HB), sb = new Float64Array(HB), sa = new Float64Array(HB);
    var hasClear = false;
    var i, v, r, g, b, a, k;
    for (i = 0; i < u32.length; i++) {
      v = u32[i];
      a = v >>> 24;
      if (a < 8) { hasClear = true; continue; }
      r = v & 255; g = (v >>> 8) & 255; b = (v >>> 16) & 255;
      k = ((r >> 3) << 14) | ((g >> 3) << 9) | ((b >> 3) << 4) | (a >> 4);
      cnt[k]++; sr[k] += r; sg[k] += g; sb[k] += b; sa[k] += a;
    }
    var keys = [];
    for (k = 0; k < HB; k++) if (cnt[k]) keys.push(k);
    var n = keys.length;
    var bc = new Float64Array(n), br = new Float64Array(n), bg = new Float64Array(n), bb = new Float64Array(n), ba = new Float64Array(n);
    keys.forEach(function (key, j) {
      var c = cnt[key];
      bc[j] = c; br[j] = sr[key] / c; bg[j] = sg[key] / c; bb[j] = sb[key] / c; ba[j] = sa[key] / c;
    });
    cnt = sr = sg = sb = sa = null;
    var chans = [br, bg, bb, ba];
    var maxColors = hasClear ? 255 : 256;

    // Median cut over bucket indices; boxes are [start, end) ranges of `order`.
    var order = new Uint32Array(n);
    for (i = 0; i < n; i++) order[i] = i;
    function boxInfo(start, end) {
      var lo = [255, 255, 255, 255], hi = [0, 0, 0, 0], total = 0;
      for (var p = start; p < end; p++) {
        var id = order[p];
        total += bc[id];
        for (var c = 0; c < 4; c++) {
          var x = chans[c][id];
          if (x < lo[c]) lo[c] = x;
          if (x > hi[c]) hi[c] = x;
        }
      }
      var axis = 0, range = -1;
      for (var c2 = 0; c2 < 4; c2++) if (hi[c2] - lo[c2] > range) { range = hi[c2] - lo[c2]; axis = c2; }
      return { start: start, end: end, axis: axis, score: end - start > 1 ? range * range * total : -1, total: total };
    }
    var boxes = n ? [boxInfo(0, n)] : [];
    while (boxes.length < maxColors) {
      var bi = -1;
      for (i = 0; i < boxes.length; i++) if (boxes[i].score > 0 && (bi < 0 || boxes[i].score > boxes[bi].score)) bi = i;
      if (bi < 0) break;
      var box = boxes[bi];
      var ch = chans[box.axis];
      order.subarray(box.start, box.end).sort(function (x, y) { return ch[x] - ch[y]; });
      var half = box.total / 2, acc = 0, cut = box.end - 1;
      for (var p = box.start; p < box.end - 1; p++) {
        acc += bc[order[p]];
        if (acc >= half) { cut = p + 1; break; }
      }
      boxes.splice(bi, 1, boxInfo(box.start, cut), boxInfo(cut, box.end));
    }

    var pr = [], pg = [], pb = [], pa = [];
    boxes.forEach(function (bx) {
      var t = 0, r0 = 0, g0 = 0, b0 = 0, a0 = 0;
      for (var p = bx.start; p < bx.end; p++) {
        var id = order[p], c = bc[id];
        t += c; r0 += br[id] * c; g0 += bg[id] * c; b0 += bb[id] * c; a0 += ba[id] * c;
      }
      pr.push(r0 / t); pg.push(g0 / t); pb.push(b0 / t); pa.push(a0 / t);
    });
    var m = pr.length;
    function nearest(r1, g1, b1, a1) {
      var best = 0, bestD = Infinity;
      for (var j = 0; j < m; j++) {
        var dr = r1 - pr[j], dg = g1 - pg[j], db = b1 - pb[j], da = a1 - pa[j];
        var d = dr * dr + dg * dg + db * db + da * da;
        if (d < bestD) { bestD = d; best = j; }
      }
      return best;
    }
    // A couple of weighted k-means passes pull the median-cut colors onto the data.
    var passes = n * m <= 40e6 ? 2 : (n * m <= 120e6 ? 1 : 0);
    for (var pass = 0; pass < passes; pass++) {
      var tr = new Float64Array(m), tg = new Float64Array(m), tb = new Float64Array(m), ta = new Float64Array(m), tc = new Float64Array(m);
      for (i = 0; i < n; i++) {
        var j = nearest(br[i], bg[i], bb[i], ba[i]), c = bc[i];
        tc[j] += c; tr[j] += br[i] * c; tg[j] += bg[i] * c; tb[j] += bb[i] * c; ta[j] += ba[i] * c;
      }
      for (j = 0; j < m; j++) if (tc[j]) { pr[j] = tr[j] / tc[j]; pg[j] = tg[j] / tc[j]; pb[j] = tb[j] / tc[j]; pa[j] = ta[j] / tc[j]; }
    }
    var pal = new Uint32Array(m);
    for (j = 0; j < m; j++) {
      pr[j] = Math.round(pr[j]); pg[j] = Math.round(pg[j]); pb[j] = Math.round(pb[j]); pa[j] = Math.round(pa[j]);
      pal[j] = (pr[j] | (pg[j] << 8) | (pb[j] << 16) | (pa[j] << 24)) >>> 0;
    }

    // Serpentine Floyd-Steinberg with a lazily filled 6-bit RGB + 4-bit alpha lookup.
    var lut = new Int16Array(1 << 22).fill(-1);
    var out = new Uint32Array(u32.length);
    var errA = new Float32Array((w + 2) * 4), errB = new Float32Array((w + 2) * 4);
    for (var y = 0; y < h; y++) {
      var cur = errA, next = errB;
      next.fill(0);
      var ltr = (y & 1) === 0;
      for (var s = 0; s < w; s++) {
        var x = ltr ? s : w - 1 - s;
        var idx = y * w + x;
        v = u32[idx];
        if ((v >>> 24) < 8) { out[idx] = 0; continue; }
        var e = (x + 1) * 4;
        r = Math.min(255, Math.max(0, (v & 255) + cur[e]));
        g = Math.min(255, Math.max(0, ((v >>> 8) & 255) + cur[e + 1]));
        b = Math.min(255, Math.max(0, ((v >>> 16) & 255) + cur[e + 2]));
        a = Math.min(255, Math.max(8, (v >>> 24) + cur[e + 3]));
        k = ((r >> 2) << 16) | ((g >> 2) << 10) | ((b >> 2) << 4) | (a >> 4);
        var q = lut[k];
        if (q < 0) q = lut[k] = nearest(r, g, b, a);
        out[idx] = pal[q];
        var er = (r - pr[q]) * QUANT_DITHER, eg = (g - pg[q]) * QUANT_DITHER, eb = (b - pb[q]) * QUANT_DITHER, ea = (a - pa[q]) * QUANT_DITHER;
        var fwd = ltr ? 4 : -4;
        // 7/16 ahead, 3/16 behind-below, 5/16 below, 1/16 ahead-below.
        cur[e + fwd] += er * 0.4375; cur[e + fwd + 1] += eg * 0.4375; cur[e + fwd + 2] += eb * 0.4375; cur[e + fwd + 3] += ea * 0.4375;
        next[e - fwd] += er * 0.1875; next[e - fwd + 1] += eg * 0.1875; next[e - fwd + 2] += eb * 0.1875; next[e - fwd + 3] += ea * 0.1875;
        next[e] += er * 0.3125; next[e + 1] += eg * 0.3125; next[e + 2] += eb * 0.3125; next[e + 3] += ea * 0.3125;
        next[e + fwd] += er * 0.0625; next[e + fwd + 1] += eg * 0.0625; next[e + fwd + 2] += eb * 0.0625; next[e + fwd + 3] += ea * 0.0625;
      }
      errA = next;
      errB = cur;
    }
    return out;
  }

  async function optimizePng(b, lossy) {
    var chunks = parsePngChunks(b);
    if (!chunks) return null;
    // Metadata-only pass: same pixel data, fewer chunks.
    var stripped = concatBytes([PNG_SIGNATURE].concat(chunks.filter(keepPngChunk).map(function (c) { return c.raw; })));
    var best = stripped;

    var info = pngDecodeInfo(chunks[0].data);
    var types = chunks.map(function (c) { return c.type; });
    var unknownCritical = types.some(function (t) { return isCriticalChunk(t) && ['IHDR', 'PLTE', 'IDAT', 'IEND'].indexOf(t) === -1; });
    var canEncode = window.CompressionStream && window.DecompressionStream && !unknownCritical &&
      types.indexOf('acTL') === -1 && info.w > 0 && info.h > 0 && info.w * info.h <= COMPRESS_MAX_PIXELS;
    if (!canEncode) return best;
    var canRepack = info.interlace === 0 && PNG_CHANNELS[info.ct] &&
      [1, 2, 4, 8].indexOf(info.depth) !== -1 && (info.depth === 8 || info.ct === 0 || info.ct === 3);

    var u32 = null;
    try {
      if (canRepack) {
        var plte = null, trns = null, idatParts = [];
        chunks.forEach(function (c) {
          if (c.type === 'PLTE') plte = c.data;
          else if (c.type === 'tRNS') trns = c.data;
          else if (c.type === 'IDAT') idatParts.push(c.data);
        });
        if (info.ct !== 3 || plte) {
          var lay = pngLayout(info.w, info.depth, info.ct);
          var raw = await inflateZlibLimited(concatBytes(idatParts), info.h * (lay.rowBytes + 1));
          u32 = pngToRgba(info, raw, plte, trns);
          raw = null;
          best = await pngEncodeBest(u32, info, chunks, best);
        }
      }
    } catch (err) {
      console.warn('PNG repack skipped:', err && err.message);
      u32 = null;
    }
    if (!lossy) return best;

    try {
      if (!u32) {
        var dec = await decodeImageRgba(new Blob([b], { type: 'image/png' }));
        u32 = dec.u32;
      }
      var quantized = quantizeRgba(u32, info.w, info.h);
      u32 = null;
      // Gamma/ICC chunks still describe the same color values, so they stay valid.
      best = await pngEncodeBest(quantized, info, chunks, best);
    } catch (err) {
      console.warn('PNG quantize skipped:', err && err.message);
    }
    return best;
  }

  // Lossy re-encode for JPEG/WebP; EXIF orientation is baked into the pixels.
  var COMPRESS_LOSSY_QUALITY = 0.82;
  async function reencodeImage(file, mime) {
    var bmp = await createImageBitmap(file);
    try {
      if (bmp.width * bmp.height > COMPRESS_MAX_PIXELS) throw new Error('รูปใหญ่เกินไป (เกิน 36 ล้านพิกเซล)');
      var canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      var ctx = canvas.getContext('2d');
      if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.drawImage(bmp, 0, 0);
      var blob = await canvasToBlob(canvas, mime, COMPRESS_LOSSY_QUALITY);
      // Browsers without a WebP encoder silently fall back to PNG.
      if (blob.type !== mime) return null;
      return new Uint8Array(await blob.arrayBuffer());
    } finally {
      bmp.close();
    }
  }

  async function compressImage(file, lossy) {
    var bytes = new Uint8Array(await file.arrayBuffer());
    var kind = sniffImageKind(bytes);
    if (!kind) throw new Error('ไฟล์นี้ไม่ใช่ JPG, PNG หรือ WEBP');
    var out = null;
    if (kind === 'png') out = await optimizePng(bytes, lossy);
    else {
      out = kind === 'jpg' ? optimizeJpeg(bytes) : optimizeWebp(bytes);
      if (lossy) {
        try {
          var re = await reencodeImage(file, COMPRESS_MIME[kind]);
          if (re && (!out || re.length < out.length)) out = re;
        } catch (err) {
          console.warn('Re-encode skipped:', err && err.message);
        }
      }
    }
    if (!out || out.length >= bytes.length) return { kind: kind, blob: null };
    return { kind: kind, blob: new Blob([out], { type: COMPRESS_MIME[kind] }) };
  }

  // ---------- Color picker ----------
  var CP_MAX_BYTES = 30 * 1024 * 1024;
  var CP_MAX_SIDE = 1600; // display canvas cap; picks are still exact at this size
  var CP_PALETTE_SIZE = 8;
  var CP_PICKED_MAX = 16;

  function cpHex(r, g, b) {
    return '#' + [r, g, b].map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('').toUpperCase();
  }
  function cpHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    var h = 0, s = 0, l = (mx + mn) / 2, d = mx - mn;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = Math.round(h * 60);
      if (h < 0) h += 360;
    }
    return 'hsl(' + h + ', ' + Math.round(s * 100) + '%, ' + Math.round(l * 100) + '%)';
  }
  function cpTextOn(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#ffffff';
  }

  // Dominant colors: 4-bit-per-channel histogram on a downscaled copy, then
  // the most frequent bucket means, skipping ones too close to a pick.
  function extractPalette(canvas, count) {
    var scale = Math.min(1, 160 / Math.max(canvas.width, canvas.height));
    var w = Math.max(1, Math.round(canvas.width * scale));
    var h = Math.max(1, Math.round(canvas.height * scale));
    var small = document.createElement('canvas');
    small.width = w;
    small.height = h;
    var sctx = small.getContext('2d');
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(canvas, 0, 0, w, h);
    var a = sctx.getImageData(0, 0, w, h).data;
    var cnt = new Uint32Array(4096), sr = new Float64Array(4096), sg = new Float64Array(4096), sb = new Float64Array(4096);
    var i;
    for (i = 0; i < a.length; i += 4) {
      if (a[i + 3] < 128) continue; // transparent pixels are not part of the image colors
      var k = ((a[i] >> 4) << 8) | ((a[i + 1] >> 4) << 4) | (a[i + 2] >> 4);
      cnt[k]++; sr[k] += a[i]; sg[k] += a[i + 1]; sb[k] += a[i + 2];
    }
    var buckets = [];
    for (i = 0; i < 4096; i++) {
      if (cnt[i]) buckets.push({ n: cnt[i], r: Math.round(sr[i] / cnt[i]), g: Math.round(sg[i] / cnt[i]), b: Math.round(sb[i] / cnt[i]) });
    }
    buckets.sort(function (x, y) { return y.n - x.n; });
    var picks = [];
    [56, 28, 0].some(function (minDist) {
      buckets.forEach(function (c) {
        if (picks.length >= count || picks.indexOf(c) !== -1) return;
        var near = picks.some(function (p) {
          var dr = p.r - c.r, dg = p.g - c.g, db = p.b - c.b;
          return Math.sqrt(dr * dr + dg * dg + db * db) < minDist;
        });
        if (!near) picks.push(c);
      });
      return picks.length >= count;
    });
    return picks;
  }

  function initColorPickerView() {
    var state = { file: null, picked: [] };

    var $dropzone = $('#cp-dropzone');
    var $fileInput = $('#cp-file-input');
    var $uploadError = $('#cp-upload-error');
    var $panel = $('#cp-panel');
    var $fileName = $('#cp-file-name');
    var canvas = document.getElementById('cp-canvas');
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    var $hover = $('#cp-hover');
    var $hoverSwatch = $('#cp-hover-swatch');
    var $hoverHex = $('#cp-hover-hex');
    var $palette = $('#cp-palette');
    var $pickedWrap = $('#cp-picked-wrap');
    var $picked = $('#cp-picked');
    var $detail = $('#cp-detail');
    var $detailSwatch = $('#cp-detail-swatch');
    var $detailValues = $('#cp-detail-values');
    var $statusEl = $('#cp-status');
    var $btnCopyPalette = $('#btn-cp-copy-palette');
    var palette = [];

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    async function copy(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอก ' + label + ' แล้ว', 'good');
      } catch (err) {
        setStatus('คัดลอกไม่สำเร็จ', 'bad');
      }
    }

    function makeSwatch(c) {
      var hex = cpHex(c.r, c.g, c.b);
      return $('<button>').attr({ type: 'button', title: hex, 'aria-label': 'สี ' + hex })
        .addClass('flex flex-col rounded-lg overflow-hidden border border-line bg-surface cursor-pointer transition duration-150 hover:-translate-y-0.5 hover:border-accent')
        .append(
          $('<span>').addClass('block h-10 w-full').css('background-color', hex),
          $('<span>').addClass('block px-1 py-1 text-[11px] font-mono font-bold text-center text-ink').text(hex)
        )
        .on('click', function () { showDetail(c); copy(hex, hex); });
    }
    function showDetail(c) {
      var hex = cpHex(c.r, c.g, c.b);
      var rows = [
        ['HEX', hex],
        ['RGB', 'rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')'],
        ['HSL', cpHsl(c.r, c.g, c.b)]
      ];
      $detailSwatch.css({ 'background-color': hex, color: cpTextOn(c.r, c.g, c.b) });
      $detailValues.empty();
      rows.forEach(function (row) {
        $detailValues.append(
          $('<div>').addClass('flex items-center gap-2').append(
            $('<span>').addClass('w-9 flex-none text-[11.5px] font-bold text-inksoft').text(row[0]),
            $('<span>').addClass('flex-1 min-w-0 truncate text-[12.5px] font-mono font-bold').text(row[1]),
            $('<button>').attr({ type: 'button', title: 'คัดลอก ' + row[0], 'aria-label': 'คัดลอก ' + row[0] })
              .addClass('flex-none bg-transparent border-none text-inksoft cursor-pointer hover:text-accentdeep')
              .append($('<i>').addClass('bi bi-clipboard text-sm leading-none'))
              .on('click', function () { copy(row[1], row[0]); })
          )
        );
      });
      $detail.css('display', '');
    }
    function renderPicked() {
      $picked.empty();
      state.picked.forEach(function (c) { $picked.append(makeSwatch(c)); });
      $pickedWrap.css('display', state.picked.length ? '' : 'none');
    }

    function pixelAt(e) {
      var rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      var x = Math.floor((e.clientX - rect.left) / rect.width * canvas.width);
      var y = Math.floor((e.clientY - rect.top) / rect.height * canvas.height);
      if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return null;
      var d = ctx.getImageData(x, y, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2] };
    }

    async function handleFile(file) {
      var okType = /^image\/(jpeg|png|webp|bmp|gif)$/i.test(file.type) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name || '');
      if (!okType) { $uploadError.text('รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WEBP, BMP หรือ GIF'); return; }
      if (file.size > CP_MAX_BYTES) { $uploadError.text('ไฟล์ใหญ่เกิน 30 MB'); return; }
      $uploadError.text('');
      var bmp;
      try {
        bmp = await createImageBitmap(file);
      } catch (err) {
        $uploadError.text('เปิดรูปไม่สำเร็จ ไฟล์อาจเสียหาย');
        if (state.file) setStatus('เปิดรูปไม่สำเร็จ ไฟล์อาจเสียหาย', 'bad');
        return;
      }
      var scale = Math.min(1, CP_MAX_SIDE / Math.max(bmp.width, bmp.height));
      canvas.width = Math.max(1, Math.round(bmp.width * scale));
      canvas.height = Math.max(1, Math.round(bmp.height * scale));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      var dims = bmp.width + ' × ' + bmp.height + ' px';
      bmp.close();

      state.file = file;
      state.picked = [];
      renderPicked();
      $detail.css('display', 'none');
      $fileName.text((file.name || 'รูปที่วาง') + ' · ' + dims);
      palette = extractPalette(canvas, CP_PALETTE_SIZE);
      $palette.empty();
      palette.forEach(function (c) { $palette.append(makeSwatch(c)); });
      $dropzone.css('display', 'none');
      $panel.css('display', '');
      setStatus(palette.length ? 'คลิกที่สีเพื่อคัดลอก HEX' : 'ไม่พบสีในรูป (รูปโปร่งใสทั้งหมด)', 'neutral');
    }

    $(canvas).on('mousemove', function (e) {
      var c = pixelAt(e);
      if (!c) { $hover.css('display', 'none'); return; }
      var hex = cpHex(c.r, c.g, c.b);
      $hoverSwatch.css('background-color', hex);
      $hoverHex.text(hex);
      $hover.css('display', '');
    });
    $(canvas).on('mouseleave', function () { $hover.css('display', 'none'); });
    $(canvas).on('click', function (e) {
      var c = pixelAt(e);
      if (!c) return;
      var hex = cpHex(c.r, c.g, c.b);
      state.picked = state.picked.filter(function (p) { return cpHex(p.r, p.g, p.b) !== hex; });
      state.picked.unshift(c);
      state.picked = state.picked.slice(0, CP_PICKED_MAX);
      renderPicked();
      showDetail(c);
      copy(hex, hex);
    });

    $btnCopyPalette.on('click', function () {
      if (!palette.length) return;
      copy(palette.map(function (c) { return cpHex(c.r, c.g, c.b); }).join('\n'), 'ชุดสี');
    });
    $('#btn-cp-clear-picked').on('click', function () {
      state.picked = [];
      renderPicked();
    });
    $('#btn-cp-change').on('click', function () { $fileInput.trigger('click'); });

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.add($panel).on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.add($panel).on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.add($panel).on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files[0]) handleFile(dt.files[0]);
    });
    $fileInput.on('change', function () {
      if ($fileInput[0].files[0]) handleFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $(document).on('paste', function (e) {
      if ($viewColorPicker.attr('hidden') !== undefined) return;
      var clip = (e.originalEvent.clipboardData && e.originalEvent.clipboardData.items) || [];
      for (var i = 0; i < clip.length; i++) {
        if (clip[i].kind !== 'file' || !/^image\//.test(clip[i].type)) continue;
        var blob = clip[i].getAsFile();
        if (!blob) continue;
        e.preventDefault();
        var ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        handleFile(new File([blob], 'pasted-image-' + fileTimestamp(new Date()) + '.' + ext, { type: blob.type }));
        return;
      }
    });
  }

  function initImageCompressView() {
    var items = []; // { id, file, url, status: 'queued'|'working'|'done'|'same'|'error', blob, kind, error }
    var nextId = 1;
    var running = false;
    var lossy = false;

    var $dropzone = $('#imgc-dropzone');
    var $fileInput = $('#imgc-file-input');
    var $uploadError = $('#imgc-upload-error');
    var $panel = $('#imgc-panel');
    var $list = $('#imgc-list');
    var $summary = $('#imgc-summary');
    var $btnAll = $('#btn-imgc-download-all');
    var $statusEl = $('#imgc-status');
    var $modes = $('#imgc-mode button');
    var $modeNote = $('#imgc-mode-note');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function renderMode() {
      $modes.each(function () {
        var on = ($(this).data('mode') === 'lossy') === lossy;
        $(this).attr('aria-checked', on ? 'true' : 'false')
          .toggleClass('bg-accent text-accentink shadow-sm', on)
          .toggleClass('text-inksoft hover:text-ink', !on);
      });
      $modeNote.text(lossy
        ? 'PNG ลดเหลือไม่เกิน 256 สีแบบกระจายสี (เหมือน TinyPNG) · JPG/WEBP บีบอัดใหม่ที่คุณภาพ 82% · ตาเปล่าแทบไม่เห็นความต่าง'
        : 'พิกเซลเหมือนเดิมทุกจุด · ตัดข้อมูลแฝงและจัดเก็บ PNG ใหม่ · ภาพถ่ายจะลดได้น้อย');
    }
    function outputName(item) {
      var name = item.file.name || 'image';
      var dotIdx = name.lastIndexOf('.');
      var base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
      return base + '-compressed.' + (item.kind === 'jpg' ? 'jpg' : item.kind);
    }
    function percentSaved(before, after) {
      var pct = (1 - after / before) * 100;
      return pct < 0.1 ? '<0.1%' : pct.toFixed(1) + '%';
    }

    function render() {
      $list.empty();
      var before = 0, after = 0, ready = 0, busy = 0;
      items.forEach(function (item) {
        var $row = $('<div>').addClass('flex items-center gap-3 bg-surface border border-line rounded-xl px-3 py-2.5 shadow-sm');
        var $thumb = $('<span>').addClass('flex h-11 w-11 flex-none items-center justify-center rounded-lg overflow-hidden bg-surface2 ring-1 ring-line')
          .append(item.status === 'error'
            ? $('<i>').addClass('bi bi-file-earmark-x text-lg text-bad leading-none')
            : $('<img>').attr({ src: item.url, alt: '' }).addClass('h-full w-full object-cover'));
        var $meta = $('<div>').addClass('flex-1 min-w-0');
        $meta.append($('<div>').addClass('font-semibold text-[13px] truncate').text(item.file.name || 'image'));
        var $line = $('<div>').addClass('flex items-center gap-1.5 flex-wrap text-[11.5px] mt-0.5');
        if (item.status === 'done') {
          before += item.file.size;
          after += item.blob.size;
          ready++;
          $line.append(
            $('<span>').addClass('text-inksoft').text(formatSize(item.file.size) + ' → '),
            $('<span>').addClass('font-bold text-ink').text(formatSize(item.blob.size)),
            $('<span>').addClass('rounded-full bg-goodsoft text-good font-bold px-1.5 py-px text-[10.5px]').text('−' + percentSaved(item.file.size, item.blob.size))
          );
        } else if (item.status === 'same') {
          $line.append($('<span>').addClass('text-inksoft').text(formatSize(item.file.size) + ' · ลดขนาดเพิ่มไม่ได้แล้ว' + (lossy ? '' : ' (ลองโหมด "ลดขนาดมากขึ้น")')));
        } else if (item.status === 'error') {
          $line.append($('<span>').addClass('text-bad').text(item.error));
        } else {
          busy++;
          $line.append(
            $('<span>').addClass('spinner inline-block w-[11px] h-[11px] rounded-full border-2 border-accent/30 border-t-accent animate-spin'),
            $('<span>').addClass('text-inksoft').text(item.status === 'working' ? 'กำลังบีบอัด…' : 'รอคิว…')
          );
        }
        $meta.append($line);

        var $dl = $('<button>').attr({ type: 'button', title: 'ดาวน์โหลด', 'aria-label': 'ดาวน์โหลด' })
          .addClass('flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-accent text-accentink hover:bg-accentdeep disabled:bg-line disabled:text-inkfaint disabled:pointer-events-none')
          .prop('disabled', item.status !== 'done')
          .append($('<i>').addClass('bi bi-download text-sm leading-none'))
          .on('click', function () { downloadItems([item]); });
        var $remove = $('<button>').attr({ type: 'button', title: 'นำออก', 'aria-label': 'นำออก' })
          .addClass('flex h-8 w-8 flex-none items-center justify-center rounded-lg text-inksoft hover:text-bad hover:bg-badsoft')
          .append($('<i>').addClass('bi bi-x-lg text-sm leading-none'))
          .on('click', function () { removeItem(item); });
        $row.append($thumb, $meta, $dl, $remove);
        $list.append($row);
      });

      $panel.css('display', items.length ? 'block' : 'none');
      if (ready) {
        $summary.text(items.length + ' ไฟล์ · ลดลงรวม ' + formatSize(before - after) + ' (−' + percentSaved(before, after) + ')');
      } else {
        $summary.text(items.length + ' ไฟล์' + (busy ? '' : ' · ไม่มีไฟล์ที่ลดขนาดได้'));
      }
      $btnAll.prop('disabled', !ready || busy > 0);
      $btnAll.find('.btn-label').text(ready > 1 ? 'ดาวน์โหลดทั้งหมด (.zip)' : 'ดาวน์โหลด');
    }

    function removeItem(item) {
      var idx = items.indexOf(item);
      if (idx === -1) return;
      items.splice(idx, 1);
      URL.revokeObjectURL(item.url);
      item.removed = true;
      setStatus('', 'neutral');
      render();
    }

    async function runQueue() {
      if (running) return;
      running = true;
      try {
        for (;;) {
          var item = items.find(function (it) { return it.status === 'queued'; });
          if (!item) break;
          item.status = 'working';
          render();
          try {
            var res = await compressImage(item.file, lossy);
            item.kind = res.kind;
            item.blob = res.blob;
            item.status = res.blob ? 'done' : 'same';
            // Mode changed mid-run: redo with the new setting.
            if (item.redo) { item.redo = false; item.status = 'queued'; item.blob = null; }
          } catch (err) {
            console.error(err);
            item.status = 'error';
            item.error = (err && err.message) || 'บีบอัดไม่สำเร็จ';
          }
          if (!item.removed) render();
        }
      } finally {
        running = false;
      }
    }

    function addFiles(fileList) {
      var files = Array.prototype.slice.call(fileList || []);
      if (!files.length) return;
      var errors = [];
      files.forEach(function (file) {
        var okType = /^image\/(jpeg|png|webp)$/i.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name || '');
        if (!okType) { errors.push((file.name || 'ไฟล์') + ': รองรับเฉพาะ JPG, PNG, WEBP'); return; }
        if (file.size > COMPRESS_MAX_BYTES) { errors.push((file.name || 'ไฟล์') + ': ใหญ่เกิน 50 MB'); return; }
        if (items.length >= COMPRESS_MAX_FILES) { errors.push('เพิ่มได้สูงสุด ' + COMPRESS_MAX_FILES + ' ไฟล์ต่อครั้ง'); return; }
        items.push({ id: nextId++, file: file, url: URL.createObjectURL(file), status: 'queued' });
      });
      $uploadError.text(errors.length ? errors.filter(function (e, i) { return errors.indexOf(e) === i; }).join(' · ') : '');
      setStatus('', 'neutral');
      render();
      runQueue();
    }

    async function downloadItems(list) {
      var done = list.filter(function (it) { return it.status === 'done'; });
      if (!done.length) return;
      try {
        var res = await deliverFiles(done.map(function (it) { return { name: outputName(it), blob: it.blob }; }),
          'compressed-images-' + fileTimestamp(new Date()));
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    }

    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      if (dt && dt.files) addFiles(dt.files);
    });
    $fileInput.on('change', function () {
      addFiles($fileInput[0].files);
      $fileInput.val('');
    });
    $(document).on('paste', function (e) {
      if ($viewImageCompress.attr('hidden') !== undefined) return;
      var list = [];
      var clip = (e.originalEvent.clipboardData && e.originalEvent.clipboardData.items) || [];
      for (var i = 0; i < clip.length; i++) {
        if (clip[i].kind !== 'file' || !/^image\//.test(clip[i].type)) continue;
        var blob = clip[i].getAsFile();
        if (!blob) continue;
        var ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        list.push(new File([blob], 'pasted-image-' + fileTimestamp(new Date()) + '.' + ext, { type: blob.type }));
      }
      if (list.length) { e.preventDefault(); addFiles(list); }
    });
    $btnAll.on('click', function () { downloadItems(items); });
    $modes.on('click', function () {
      var next = $(this).data('mode') === 'lossy';
      if (next === lossy) return;
      lossy = next;
      renderMode();
      items.forEach(function (it) {
        if (it.status === 'working') it.redo = true;
        else if (it.status !== 'error') { it.status = 'queued'; it.blob = null; }
      });
      setStatus('', 'neutral');
      render();
      runQueue();
    });
    renderMode();
    $('#btn-imgc-clear').on('click', function () {
      items.forEach(function (it) { URL.revokeObjectURL(it.url); it.removed = true; });
      items = [];
      $uploadError.text('');
      setStatus('', 'neutral');
      render();
    });
  }

  // ---------- AI upscale ----------
  // Requests go to the Cloudflare Worker in worker/upscale, which holds FAL_KEY.
  // Never put the fal.ai key in this file: everything here is public.
  var UPSCALE_API_URL = 'https://toolbox-upscale.jarps-tools.workers.dev/upscale';
  var UPSCALE_MAX_BYTES = 10 * 1024 * 1024;
  // Caps output at ~36 MP, same budget as the compress tool.
  var UPSCALE_MAX_INPUT_PIXELS = { 2: 9 * 1000 * 1000, 4: 2.25 * 1000 * 1000 };
  var UPSCALE_ERRORS = {
    rate_limited: 'ใช้งานถี่เกินไป รอสักครู่แล้วลองใหม่',
    too_large: 'ไฟล์ใหญ่เกิน 10 MB',
    bad_image: 'รูปแบบไฟล์ไม่ถูกต้อง',
    upstream_timeout: 'ประมวลผลนานเกินไป ลองใช้รูปที่เล็กลง',
    upstream_error: 'บริการขยายภาพขัดข้อง ลองใหม่อีกครั้ง',
    not_configured: 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า FAL_KEY',
    forbidden: 'โดเมนนี้ไม่ได้รับอนุญาตให้ใช้บริการขยายภาพ',
    bad_pin: 'PIN ไม่ถูกต้อง'
  };
  var UPSCALE_VERIFY_URL = UPSCALE_API_URL.replace(/\/upscale$/, '/verify');
  var UPSCALE_PIN_KEY = 'toolbox.upscalePin';
  // Session by default; localStorage only when the user ticks "remember".
  function upscalePinGet() {
    try { return sessionStorage.getItem(UPSCALE_PIN_KEY) || storeGet(UPSCALE_PIN_KEY) || ''; } catch (e) { return storeGet(UPSCALE_PIN_KEY) || ''; }
  }
  function upscalePinSet(pin, remember) {
    try { if (pin) sessionStorage.setItem(UPSCALE_PIN_KEY, pin); else sessionStorage.removeItem(UPSCALE_PIN_KEY); } catch (e) { /* storage unavailable */ }
    storeSet(UPSCALE_PIN_KEY, pin && remember ? pin : null);
  }
  // Prices from fal.ai model pages; THB figures are rough estimates.
  var UPSCALE_MODEL_NOTES = {
    esrgan: 'Real-ESRGAN · เร็ว ราคาถูก (~0.1 บาท/ภาพ) · ตัวหนังสือและหน้าคนขนาดเล็กอาจเพี้ยน',
    seedvr: 'SeedVR2 · รักษาตัวหนังสือและใบหน้าได้ดีกว่า ($0.001/ล้านพิกเซล ~0.4 บาท/ภาพ)',
    topaz: 'Topaz · คุณภาพสูงสุด ปรับใบหน้าได้ ($0.08/ภาพ ~2.7 บาท)'
  };

  function initUpscaleView() {
    var file = null, mime = '', srcUrl = null, srcW = 0, srcH = 0;
    var outBlob = null, outUrl = null;
    var model = 'seedvr', type = 'photo', scale = 2, busy = false;

    var $dropzone = $('#ups-dropzone');
    var $fileInput = $('#ups-file-input');
    var $uploadError = $('#ups-upload-error');
    var $panel = $('#ups-panel');
    var $before = $('#ups-before');
    var $beforeInfo = $('#ups-before-info');
    var $after = $('#ups-after');
    var $afterPh = $('#ups-after-placeholder');
    var $afterInfo = $('#ups-after-info');
    var $btnRun = $('#btn-ups-run');
    var $btnDl = $('#btn-ups-download');
    var $statusEl = $('#ups-status');
    var $types = $('#ups-type button');
    var $scales = $('#ups-scale button');
    var $face = $('#ups-face');
    var $faceWrap = $('#ups-face-wrap');
    var $topazWrap = $('#ups-topaz-wrap');
    var $topazVariant = $('#ups-topaz-variant');
    var $lock = $('#ups-lock');
    var $main = $('#ups-main');
    var $pinForm = $('#ups-pin-form');
    var $pin = $('#ups-pin');
    var $pinRemember = $('#ups-pin-remember');
    var $pinError = $('#ups-pin-error');
    var $btnUnlock = $('#btn-ups-unlock');
    var $btnLock = $('#btn-ups-lock');
    var $models = $('#ups-model button');
    var $modelNote = $('#ups-model-note');
    var $fileName = $('#ups-file-name');
    var $panelError = $('#ups-panel-error');
    var $btnChange = $('#btn-ups-change');
    var $btnClear = $('#btn-ups-clear');
    var $afterOpen = $('#btn-ups-after-open');
    var $afterHint = $('#ups-after-hint');
    var $busy = $('#ups-busy');
    var $busyTime = $('#ups-busy-time');
    var $back = $('#btn-upscale-back');
    // Moved to <body>: the section's fade-in transform would make position:fixed relative to it.
    var $viewer = $('#ups-viewer').appendTo(document.body);
    var $viewerStage = $('#ups-viewer-stage');
    var $viewerImg = $('#ups-viewer-img');
    var $viewerInfo = $('#ups-viewer-info');
    var $viewerZoom = $('#btn-ups-viewer-zoom');
    var busyTimer = null;
    var outW = 0, outH = 0;

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function toggleGroup($btns, isOn) {
      $btns.each(function () {
        var on = isOn($(this));
        $(this).attr('aria-checked', on ? 'true' : 'false')
          .toggleClass('bg-accent text-accentink shadow-sm', on)
          .toggleClass('text-inksoft hover:text-ink', !on);
      });
    }
    function renderOptions() {
      toggleGroup($models, function ($b) { return $b.data('model') === model; });
      toggleGroup($types, function ($b) { return $b.data('type') === type; });
      toggleGroup($scales, function ($b) { return Number($b.data('scale')) === scale; });
      // SeedVR2 has no face option; ESRGAN's GFPGAN only suits photos.
      $faceWrap.toggle(model === 'topaz' || (model === 'esrgan' && type === 'photo'));
      if (model === 'topaz') $topazWrap.removeAttr('hidden'); else $topazWrap.attr('hidden', true);
      $modelNote.text(UPSCALE_MODEL_NOTES[model]);
    }
    function showLocked(msg) {
      closeViewer();
      $main.attr('hidden', true);
      $btnLock.attr('hidden', true);
      $lock.removeAttr('hidden');
      $pin.val('');
      $pinError.text(msg || '');
      $pin.trigger('focus');
    }
    function showUnlocked() {
      $lock.attr('hidden', true);
      $pinError.text('');
      $main.removeAttr('hidden');
      $btnLock.removeAttr('hidden');
    }
    async function unlock() {
      var pin = $pin.val();
      if (!pin) { $pinError.text('กรุณาใส่ PIN'); return; }
      $btnUnlock.prop('disabled', true);
      $pinError.text('');
      try {
        var res;
        try {
          res = await fetch(UPSCALE_VERIFY_URL, { method: 'POST', headers: { 'X-Upscale-Pin': pin } });
        } catch (e) {
          throw new Error('เชื่อมต่อเซิร์ฟเวอร์ขยายภาพไม่ได้');
        }
        if (res.status === 204) {
          upscalePinSet(pin, $pinRemember.prop('checked'));
          showUnlocked();
          return;
        }
        var code = '';
        try { code = (await res.json()).error; } catch (e) { /* non-JSON error body */ }
        throw new Error(UPSCALE_ERRORS[code] || ('ตรวจสอบ PIN ไม่สำเร็จ (HTTP ' + res.status + ')'));
      } catch (err) {
        $pinError.text((err && err.message) || 'ตรวจสอบ PIN ไม่สำเร็จ');
        $pin.trigger('select');
      } finally {
        $btnUnlock.prop('disabled', false);
      }
    }
    function showFileError(msg) {
      $uploadError.text(msg || '');
      $panelError.text(msg || '');
    }
    function limitError() {
      if (!file || srcW * srcH <= UPSCALE_MAX_INPUT_PIXELS[scale]) return '';
      return 'ภาพใหญ่เกินไปสำหรับ ' + scale + 'x (สูงสุดประมาณ ' + (UPSCALE_MAX_INPUT_PIXELS[scale] / 1e6) + ' ล้านพิกเซล)';
    }
    function updateRunState() {
      var err = limitError();
      $btnRun.prop('disabled', !file || busy || !!err);
      if (err) setStatus(err, 'bad');
    }
    // Lock every input while a request is in flight; drop/paste are also rejected in loadFile.
    function setBusy(on) {
      busy = on;
      $models.add($types).add($scales).add($face).add($topazVariant).add($back).add($btnChange).add($btnClear).add($btnLock).prop('disabled', on);
      $models.add($types).add($scales).toggleClass('opacity-50 pointer-events-none', on);
      $faceWrap.toggleClass('opacity-50 pointer-events-none', on);
      $back.toggleClass('opacity-50 pointer-events-none', on);
      $dropzone.toggleClass('opacity-50 pointer-events-none', on)
        .attr({ 'aria-disabled': on ? 'true' : 'false', tabindex: on ? '-1' : '0' });
      $btnRun.find('.btn-label').text(on ? 'กำลังขยายภาพ…' : 'ขยายภาพ');
      clearInterval(busyTimer);
      busyTimer = null;
      if (on) {
        var started = Date.now();
        $busyTime.text('0 วินาที');
        busyTimer = setInterval(function () {
          $busyTime.text(Math.floor((Date.now() - started) / 1000) + ' วินาที');
        }, 1000);
        $busy.removeAttr('hidden');
      } else {
        $busy.attr('hidden', true);
      }
      updateRunState();
    }
    function clearResult() {
      closeViewer();
      if (outUrl) URL.revokeObjectURL(outUrl);
      outUrl = null;
      outBlob = null;
      outW = outH = 0;
      $after.removeAttr('src');
      $afterOpen.attr('hidden', true);
      $afterHint.attr('hidden', true);
      $afterPh.removeAttr('hidden');
      $afterInfo.text('');
      $btnDl.prop('disabled', true);
    }

    function setViewerFit(fit) {
      $viewerStage.toggleClass('is-fit', fit);
      $viewerZoom.find('i').attr('class', 'bi text-sm leading-none ' + (fit ? 'bi-zoom-in' : 'bi-zoom-out'));
      $viewerZoom.find('span').text(fit ? 'ขนาดจริง' : 'พอดีจอ');
    }
    function openViewer() {
      if (!outUrl) return;
      $viewerImg.attr('src', outUrl);
      $viewerInfo.text(outW && outH ? outW + ' × ' + outH + ' · ' + formatSize(outBlob.size) : formatSize(outBlob.size));
      setViewerFit(true);
      $viewer.removeAttr('hidden');
      $('#btn-ups-viewer-close').trigger('focus');
    }
    function closeViewer() {
      if ($viewer.attr('hidden') !== undefined) return;
      $viewer.attr('hidden', true);
      $viewerImg.removeAttr('src');
      if (outUrl) $afterOpen.trigger('focus');
    }
    function detectMime(f) {
      var t = (f.type || '').toLowerCase().replace('image/jpg', 'image/jpeg');
      if (/^image\/(jpeg|png|webp)$/.test(t)) return t;
      var m = /\.(jpe?g|png|webp)$/i.exec(f.name || '');
      if (!m) return '';
      var ext = m[1].toLowerCase();
      return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    }

    function loadFile(f) {
      if (!f) return;
      var fMime = detectMime(f);
      if (!fMime) { showFileError('รองรับเฉพาะ JPG, PNG, WEBP'); return; }
      if (f.size > UPSCALE_MAX_BYTES) { showFileError('ไฟล์ใหญ่เกิน 10 MB'); return; }
      if (busy) { showFileError('รอให้ขยายภาพปัจจุบันเสร็จก่อน'); return; }
      showFileError('');
      var url = URL.createObjectURL(f);
      var img = new Image();
      img.onload = function () {
        if (srcUrl) URL.revokeObjectURL(srcUrl);
        file = f;
        mime = fMime;
        srcUrl = url;
        srcW = img.naturalWidth;
        srcH = img.naturalHeight;
        $before.attr('src', url);
        $beforeInfo.text(srcW + ' × ' + srcH + ' · ' + formatSize(f.size));
        $fileName.text(f.name || 'image');
        clearResult();
        $dropzone.attr('hidden', true);
        $panel.css('display', 'block');
        setStatus('', 'neutral');
        updateRunState();
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        showFileError('อ่านรูปภาพไม่ได้');
      };
      img.src = url;
    }

    function readDataUrl(f) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onload = function () { resolve(reader.result); };
        reader.onerror = function () { reject(new Error('อ่านไฟล์ไม่สำเร็จ')); };
        reader.readAsDataURL(f);
      });
    }

    async function run() {
      if (!file || busy) return;
      if (!UPSCALE_API_URL) { setStatus('ยังไม่ได้ตั้งค่า UPSCALE_API_URL ใน js/app.js', 'bad'); return; }
      var current = file;
      clearResult();
      setBusy(true);
      setStatus('กำลังขยายภาพ… อาจใช้เวลา 10–60 วินาที', 'neutral');
      try {
        var dataUrl = await readDataUrl(current);
        // Browsers may report an empty or non-standard type; the worker only accepts these three.
        dataUrl = dataUrl.replace(/^data:[^;,]*;/, 'data:' + mime + ';');
        var res;
        try {
          res = await fetch(UPSCALE_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Upscale-Pin': upscalePinGet() },
            body: JSON.stringify({ image: dataUrl, model: model, type: type, scale: scale, face: $face.prop('checked'), variant: $topazVariant.val() })
          });
        } catch (e) {
          throw new Error('เชื่อมต่อเซิร์ฟเวอร์ขยายภาพไม่ได้');
        }
        if (res.status === 401) {
          // PIN was changed or revoked server-side: drop the stored copy and ask again.
          upscalePinSet('', false);
          showLocked('PIN หมดอายุหรือถูกเปลี่ยน กรุณาใส่ใหม่');
          setStatus('', 'neutral');
          return;
        }
        if (!res.ok) {
          var code = '';
          try { code = (await res.json()).error; } catch (e) { /* non-JSON error body */ }
          throw new Error(UPSCALE_ERRORS[code] || ('ขยายภาพไม่สำเร็จ (HTTP ' + res.status + ')'));
        }
        var blob = await res.blob();
        if (!/^image\/(png|jpeg|webp)$/.test(blob.type)) throw new Error('ผลลัพธ์ไม่ใช่รูปภาพ');
        if (current !== file) return;
        outBlob = blob;
        outUrl = URL.createObjectURL(blob);
        $after.one('load', function () {
          outW = this.naturalWidth;
          outH = this.naturalHeight;
          $afterInfo.text(outW + ' × ' + outH + ' · ' + formatSize(blob.size));
        });
        $after.attr('src', outUrl);
        $afterOpen.removeAttr('hidden');
        $afterHint.removeAttr('hidden');
        $afterPh.attr('hidden', true);
        $btnDl.prop('disabled', false);
        setStatus('ขยายภาพสำเร็จ · กดที่ภาพเพื่อดูก่อนดาวน์โหลด', 'good');
      } catch (err) {
        console.error(err);
        if (current === file) setStatus((err && err.message) || 'ขยายภาพไม่สำเร็จ', 'bad');
      } finally {
        setBusy(false);
      }
    }

    async function download() {
      if (!outBlob) return;
      var name = file.name || 'image';
      var dotIdx = name.lastIndexOf('.');
      var base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
      var ext = outBlob.type === 'image/jpeg' ? 'jpg' : outBlob.type.split('/')[1];
      try {
        var res = await deliverFiles([{ name: base + '-upscaled-' + scale + 'x.' + ext, blob: outBlob }], 'upscaled-' + fileTimestamp(new Date()));
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    }

    $models.on('click', function () {
      var m = $(this).data('model');
      model = Object.prototype.hasOwnProperty.call(UPSCALE_MODEL_NOTES, m) ? m : 'seedvr';
      renderOptions();
    });
    $types.on('click', function () {
      type = $(this).data('type') === 'anime' ? 'anime' : 'photo';
      renderOptions();
    });
    $pinForm.on('submit', function (e) { e.preventDefault(); unlock(); });
    $btnLock.on('click', function () {
      if (busy) return;
      upscalePinSet('', false);
      showLocked('');
    });
    $btnChange.on('click', function () { if (!busy) $fileInput.trigger('click'); });
    $btnClear.on('click', function () {
      if (busy) return;
      clearResult();
      if (srcUrl) URL.revokeObjectURL(srcUrl);
      file = null;
      srcUrl = null;
      srcW = srcH = 0;
      $before.removeAttr('src');
      $beforeInfo.text('');
      $fileName.text('');
      showFileError('');
      setStatus('', 'neutral');
      $panel.css('display', 'none');
      $dropzone.removeAttr('hidden');
      updateRunState();
    });
    $scales.on('click', function () {
      scale = Number($(this).data('scale')) === 4 ? 4 : 2;
      renderOptions();
      if (!limitError() && !busy) setStatus('', 'neutral');
      updateRunState();
    });
    $dropzone.on('click', function () { $fileInput.trigger('click'); });
    $dropzone.on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $fileInput.trigger('click'); }
    });
    $dropzone.on('dragenter dragover', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-line').addClass('border-accent bg-accentsoft');
    });
    $dropzone.on('dragleave drop', function (e) {
      e.preventDefault();
      $dropzone.removeClass('border-accent bg-accentsoft').addClass('border-line');
    });
    $dropzone.on('drop', function (e) {
      var dt = e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files[0]) loadFile(dt.files[0]);
    });
    $fileInput.on('change', function () {
      loadFile($fileInput[0].files[0]);
      $fileInput.val('');
    });
    $(document).on('paste', function (e) {
      if ($viewUpscale.attr('hidden') !== undefined) return;
      var clip = (e.originalEvent.clipboardData && e.originalEvent.clipboardData.items) || [];
      for (var i = 0; i < clip.length; i++) {
        if (clip[i].kind !== 'file' || !/^image\//.test(clip[i].type)) continue;
        var blob = clip[i].getAsFile();
        if (!blob) continue;
        var ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        e.preventDefault();
        loadFile(new File([blob], 'pasted-image-' + fileTimestamp(new Date()) + '.' + ext, { type: blob.type }));
        return;
      }
    });
    $btnRun.on('click', run);
    $btnDl.on('click', download);
    $afterOpen.on('click', openViewer);
    $('#btn-ups-viewer-close').on('click', closeViewer);
    $('#btn-ups-viewer-download').on('click', download);
    $viewerZoom.on('click', function () { setViewerFit(!$viewerStage.hasClass('is-fit')); });
    $viewerImg.on('click', function () { setViewerFit(!$viewerStage.hasClass('is-fit')); });
    // Clicking the dark area around the image closes the preview.
    $viewerStage.on('click', function (e) { if (e.target === this) closeViewer(); });
    $back.on('click', closeViewer);
    $(document).on('keydown', function (e) {
      if (e.key === 'Escape') closeViewer();
    });
    renderOptions();
    // A stored PIN is trusted until the worker answers 401.
    if (upscalePinGet()) showUnlocked(); else showLocked('');
  }

  // ---------- HTML preview ----------
  // The preview is an iframe with srcdoc and a sandbox that never includes
  // allow-same-origin, so previewed code gets an opaque origin and can't read
  // this page, its storage or cookies.
  var HTMLPV_MAX_BYTES = 2 * 1024 * 1024;
  var BEAUTIFY_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/js-beautify/1.15.1/';
  var beautifyPromise = null;
  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('โหลดไลบรารีจัดรูปแบบโค้ดไม่สำเร็จ ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต')); };
      document.head.appendChild(s);
    });
  }
  // js/css beautifiers first: html_beautify uses them for <script>/<style> blocks.
  function loadBeautify() {
    if (window.html_beautify) return Promise.resolve(window.html_beautify);
    if (!beautifyPromise) {
      beautifyPromise = loadScriptOnce(BEAUTIFY_BASE + 'beautify.min.js')
        .then(function () { return loadScriptOnce(BEAUTIFY_BASE + 'beautify-css.min.js'); })
        .then(function () { return loadScriptOnce(BEAUTIFY_BASE + 'beautify-html.min.js'); })
        .then(function () {
          if (!window.html_beautify) throw new Error('โหลดไลบรารีจัดรูปแบบโค้ดไม่สำเร็จ');
          return window.html_beautify;
        })
        .catch(function (err) { beautifyPromise = null; throw err; });
    }
    return beautifyPromise;
  }

  function initHtmlPreviewView() {
    var $code = $('#htmlpv-code');
    var $meta = $('#htmlpv-meta');
    var $frame = $('#htmlpv-frame');
    var $btnBeautify = $('#btn-htmlpv-beautify');
    var $fileInput = $('#htmlpv-file-input');
    var $statusEl = $('#htmlpv-status');
    var INDENT = '  ';
    var fileName = null;
    var timer = null;
    var escPressed = false;
    var $btnOriginal = $('#btn-htmlpv-original');
    // Pasted/imported code is beautified automatically; skip huge input so the tab stays responsive.
    var AUTO_BEAUTIFY_MAX_CHARS = 500000;
    // Snapshot of the last beautify so the user can flip back to the unformatted code.
    var original = null;
    var formatted = null;
    var showingOriginal = false;
    // Set while the editor is updated programmatically so its input event is not treated as a user edit.
    var applying = false;

    function updateOriginalButton() {
      var available = original !== null && original !== formatted;
      $btnOriginal.css('display', available ? 'flex' : 'none').attr('aria-pressed', showingOriginal ? 'true' : 'false');
      $btnOriginal.find('.btn-label').text(showingOriginal ? 'แสดงแบบจัดรูปแบบ' : 'แสดงต้นฉบับ');
    }
    function resetOriginal() {
      original = null;
      formatted = null;
      showingOriginal = false;
      updateOriginalButton();
    }

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function updateMeta() {
      var text = $code.val();
      var lines = text ? text.split('\n').length : 0;
      $meta.text('บรรทัด ' + lines.toLocaleString() + ' · ตัวอักษร ' + text.length.toLocaleString());
    }
    // srcdoc on this iframe would inherit the app's CSP and block the previewed
    // page's own scripts, so the code is handed to views/html-preview-frame.html
    // (no CSP), which renders it in a nested sandboxed srcdoc frame.
    var frameReady = false;
    $frame.on('load', function () {
      frameReady = true;
      renderPreview();
    });
    function renderPreview() {
      timer = null;
      // The frame has an opaque origin, so '*' is the only usable targetOrigin.
      if (frameReady && $frame[0].contentWindow) $frame[0].contentWindow.postMessage($code.val(), '*');
    }
    function schedulePreview() {
      updateMeta();
      if (timer) clearTimeout(timer);
      timer = setTimeout(renderPreview, $code.val().length > 200000 ? 800 : 300);
    }
    function setCode(text) {
      $code.val(text);
      schedulePreview();
    }
    async function beautify(auto, doneMsg) {
      var src = $code.val();
      if (!src.trim()) {
        if (!auto) setStatus('ยังไม่มีโค้ดให้จัดรูปแบบ', 'bad');
        return;
      }
      if (auto && src.length > AUTO_BEAUTIFY_MAX_CHARS) {
        setStatus((doneMsg ? doneMsg + ' — ' : '') + 'โค้ดยาวเกินกว่าจะจัดรูปแบบอัตโนมัติ กด Beautify เองได้', 'neutral');
        return;
      }
      $btnBeautify.prop('disabled', true).find('.spinner').removeClass('hidden').addClass('inline-block');
      try {
        var fmt = await loadBeautify();
        // The formatter loads lazily; don't overwrite edits made while it was downloading.
        if ($code.val() !== src) return;
        var out = fmt(src, {
          indent_size: INDENT.length,
          indent_char: ' ',
          wrap_line_length: 0,
          preserve_newlines: true,
          max_preserve_newlines: 1,
          indent_inner_html: true,
          extra_liners: [],
          // true also leaves a blank line before </script> and </style>
          end_with_newline: false
        });
        original = src;
        formatted = out;
        showingOriginal = false;
        if (out !== src) {
          var el = $code[0];
          // Replace through the editing API when possible so Ctrl+Z can undo it.
          applying = true;
          try {
            el.focus();
            el.select();
            if (!document.execCommand || !document.execCommand('insertText', false, out)) el.value = out;
          } finally {
            applying = false;
          }
          el.setSelectionRange(0, 0);
          el.scrollTop = 0;
          schedulePreview();
        }
        updateOriginalButton();
        if (auto) setStatus((doneMsg ? doneMsg + ' และ' : '') + 'จัดรูปแบบอัตโนมัติแล้ว (กด "แสดงต้นฉบับ" เพื่อดูโค้ดเดิม)', 'good');
        else setStatus('จัดรูปแบบโค้ดแล้ว (กด Ctrl+Z หรือ "แสดงต้นฉบับ" เพื่อย้อนกลับ)', 'good');
      } catch (err) {
        console.error(err);
        setStatus((err && err.message) || 'จัดรูปแบบไม่สำเร็จ', 'bad');
      } finally {
        $btnBeautify.prop('disabled', false).find('.spinner').addClass('hidden').removeClass('inline-block');
      }
    }

    $code.on('input', function (e) {
      if (applying) return;
      var type = e.originalEvent && e.originalEvent.inputType;
      setStatus('', 'neutral');
      schedulePreview();
      if (type === 'insertFromPaste' || type === 'insertFromDrop') beautify(true);
      else resetOriginal(); // a manual edit makes the stored original stale
    });
    // Tab indents; press Esc first to let Tab move focus out of the editor.
    $code.on('keydown', function (e) {
      if (e.key === 'Escape') { escPressed = true; return; }
      if (e.key === 'Tab' && !escPressed && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        var el = this;
        if (!document.execCommand || !document.execCommand('insertText', false, INDENT)) {
          el.setRangeText(INDENT, el.selectionStart, el.selectionEnd, 'end');
          schedulePreview();
        }
      }
      if (e.key !== 'Tab') escPressed = false;
      if (e.altKey && e.shiftKey && (e.key === 'F' || e.key === 'f')) { e.preventDefault(); beautify(); }
    });
    $code.on('blur', function () { escPressed = false; });
    $btnBeautify.on('click', function () { beautify(false); });
    $btnOriginal.on('click', function () {
      if (original === null) return;
      showingOriginal = !showingOriginal;
      setCode(showingOriginal ? original : formatted);
      updateOriginalButton();
      setStatus(showingOriginal ? 'กำลังแสดงโค้ดต้นฉบับ' : 'กำลังแสดงโค้ดที่จัดรูปแบบแล้ว', 'neutral');
    });

    $('#btn-htmlpv-open').on('click', function () { $fileInput.trigger('click'); });
    $fileInput.on('change', function () {
      var file = $fileInput[0].files[0];
      $fileInput.val('');
      if (!file) return;
      if (file.size > HTMLPV_MAX_BYTES) { setStatus('ไฟล์ใหญ่เกิน 2 MB', 'bad'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        fileName = file.name;
        resetOriginal();
        setCode(String(reader.result || ''));
        setStatus('เปิดไฟล์ ' + file.name + ' แล้ว', 'good');
        beautify(true, 'เปิดไฟล์ ' + file.name + ' แล้ว');
      };
      reader.onerror = function () { setStatus('อ่านไฟล์ไม่สำเร็จ', 'bad'); };
      reader.readAsText(file);
    });
    $('#btn-htmlpv-copy').on('click', async function () {
      var text = $code.val();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอกแล้ว', 'good');
      } catch (err) {
        $code.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C', 'bad');
      }
    });
    $('#btn-htmlpv-download').on('click', async function () {
      var text = $code.val();
      if (!text) return;
      var name = fileName || ('preview-' + fileTimestamp(new Date()) + '.html');
      if (!/\.(html?|xhtml)$/i.test(name)) name += '.html';
      try {
        var res = await deliverFiles([{ name: name, blob: new Blob([text], { type: 'text/html;charset=utf-8' }) }], name);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    });
    $('#btn-htmlpv-clear').on('click', function () {
      fileName = null;
      resetOriginal();
      setCode('');
      setStatus('', 'neutral');
      $code.trigger('focus');
    });

    updateMeta();
  }

  // ---------- Code format ----------
  // HTML/CSS/JS/JSON reuse js-beautify (loadBeautify above); SQL uses
  // sql-formatter, lazy-loaded the same way only when SQL is formatted.
  var SQL_FORMATTER_URL = 'https://cdn.jsdelivr.net/npm/sql-formatter@15.4.0/dist/sql-formatter.min.js';
  var CODEFMT_MAX_BYTES = 2 * 1024 * 1024;
  var CODEFMT_AUTO_MAX_CHARS = 500000;
  var CODE_FORMAT_LANGS = {
    html: { label: 'HTML', ext: 'html', mime: 'text/html' },
    css: { label: 'CSS', ext: 'css', mime: 'text/css' },
    javascript: { label: 'JavaScript', ext: 'js', mime: 'text/javascript' },
    json: { label: 'JSON', ext: 'json', mime: 'application/json' },
    sql: { label: 'SQL', ext: 'sql', mime: 'application/sql' }
  };
  var CODE_FORMAT_EXTS = { html: 'html', htm: 'html', css: 'css', js: 'javascript', mjs: 'javascript', cjs: 'javascript', json: 'json', sql: 'sql' };
  var SQL_DIALECTS = ['sql', 'transactsql', 'mysql', 'mariadb', 'postgresql', 'plsql', 'sqlite', 'bigquery'];
  var SQL_KEYWORD_CASES = ['upper', 'lower', 'preserve'];
  var SQL_START_RE = /^(select|insert|update|delete|merge|with|create|alter|drop|truncate|grant|revoke|declare|begin|exec|execute)\b/i;

  var sqlFormatterPromise = null;
  function loadSqlFormatter() {
    if (window.sqlFormatter) return Promise.resolve(window.sqlFormatter);
    if (!sqlFormatterPromise) {
      sqlFormatterPromise = loadScriptOnce(SQL_FORMATTER_URL)
        .then(function () {
          if (!window.sqlFormatter || typeof window.sqlFormatter.format !== 'function') throw new Error('โหลดไลบรารีจัดรูปแบบ SQL ไม่สำเร็จ');
          return window.sqlFormatter;
        })
        .catch(function (err) { sqlFormatterPromise = null; throw err; });
    }
    return sqlFormatterPromise;
  }

  // Cheap first-token heuristics; the language dropdown overrides this.
  function detectCodeLang(text) {
    var t = text.trim();
    if (t.charAt(0) === '<') return 'html';
    if (t.charAt(0) === '{' || t.charAt(0) === '[') {
      try { JSON.parse(t); return 'json'; } catch (e) { /* not JSON, keep checking */ }
    }
    if (/^--/.test(t) || SQL_START_RE.test(t)) return 'sql';
    if (/^@(media|import|charset|font-face|keyframes|supports|layer)\b/i.test(t)) return 'css';
    if (/^[^{}();=]+\{[^{}]*:[^{}]*\}/.test(t) && !/\b(function|const|let|var|return)\b|=>/.test(t)) return 'css';
    return 'javascript';
  }

  async function formatCode(text, lang, opts) {
    if (lang === 'sql') {
      var sf = await loadSqlFormatter();
      try {
        return sf.format(text, { language: opts.dialect, tabWidth: opts.indentSize, useTabs: opts.useTabs, keywordCase: opts.keywordCase, linesBetweenQueries: 1 });
      } catch (err) {
        throw new Error('SQL ไม่ถูกต้องหรือไม่รองรับใน dialect นี้: ' + ((err && err.message) || ''));
      }
    }
    await loadBeautify();
    var bopts = { indent_size: opts.indentSize, indent_char: opts.useTabs ? '\t' : ' ', indent_with_tabs: opts.useTabs, preserve_newlines: true, max_preserve_newlines: 2, end_with_newline: false };
    if (lang === 'json') {
      // Validate only: js_beautify keeps number literals as written, JSON.stringify would round big integers.
      try { JSON.parse(text); } catch (err) { throw new Error('JSON ไม่ถูกต้อง: ' + ((err && err.message) || '')); }
      return window.js_beautify(text, bopts);
    }
    if (lang === 'css') return window.css_beautify(text, bopts);
    if (lang === 'html') return window.html_beautify(text, $.extend({ indent_inner_html: true, wrap_line_length: 0, extra_liners: [] }, bopts));
    return window.js_beautify(text, bopts);
  }

  function initCodeFormatView() {
    var $input = $('#codefmt-input');
    var $output = $('#codefmt-output');
    var $lang = $('#codefmt-lang');
    var $indent = $('#codefmt-indent');
    var $dialect = $('#codefmt-dialect');
    var $keyword = $('#codefmt-keyword');
    var $sqlOptions = $('#codefmt-sql-options');
    var $btnFormat = $('#btn-codefmt-format');
    var $fileInput = $('#codefmt-file-input');
    var $inMeta = $('#codefmt-input-meta');
    var $outMeta = $('#codefmt-output-meta');
    var $statusEl = $('#codefmt-status');
    var timer = null;
    var runId = 0;
    var outputLang = null; // language of the current output, for the download extension
    var fileBase = null;

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function metaText(text) {
      var lines = text ? text.split('\n').length : 0;
      return 'บรรทัด ' + lines.toLocaleString() + ' · ตัวอักษร ' + text.length.toLocaleString();
    }
    function setBusy(busy) {
      $btnFormat.prop('disabled', busy).find('.spinner').toggleClass('hidden', !busy).toggleClass('inline-block', busy);
    }
    function setOutput(text, lang) {
      $output.val(text);
      outputLang = text ? lang : null;
      $outMeta.text(metaText(text));
    }
    function resolveLang(text) {
      var v = $lang.val();
      return CODE_FORMAT_LANGS[v] ? v : detectCodeLang(text);
    }
    function readOpts() {
      var indent = $indent.val();
      return {
        indentSize: indent === '4' ? 4 : 2,
        useTabs: indent === 'tab',
        dialect: SQL_DIALECTS.indexOf($dialect.val()) !== -1 ? $dialect.val() : 'sql',
        keywordCase: SQL_KEYWORD_CASES.indexOf($keyword.val()) !== -1 ? $keyword.val() : 'upper'
      };
    }
    function updateSqlOptions() {
      var text = $input.val();
      var show = $lang.val() === 'sql' || ($lang.val() === 'auto' && !!text.trim() && detectCodeLang(text) === 'sql');
      $sqlOptions.css('display', show ? 'flex' : 'none');
    }

    async function run() {
      if (timer) { clearTimeout(timer); timer = null; }
      var id = ++runId;
      var text = $input.val();
      updateSqlOptions();
      if (!text.trim()) {
        setBusy(false);
        setOutput('', null);
        setStatus('', 'neutral');
        return;
      }
      var lang = resolveLang(text);
      setBusy(true);
      try {
        var out = await formatCode(text, lang, readOpts());
        if (id !== runId) return; // superseded by a newer edit
        setOutput(out, lang);
        setStatus('จัดรูปแบบเป็น ' + CODE_FORMAT_LANGS[lang].label + ' แล้ว' + ($lang.val() === 'auto' ? ' (ตรวจจับอัตโนมัติ เปลี่ยนภาษาได้ที่ช่อง "ภาษา")' : ''), 'good');
      } catch (err) {
        if (id !== runId) return;
        console.error(err);
        setOutput('', null);
        setStatus((err && err.message) || 'จัดรูปแบบไม่สำเร็จ', 'bad');
      } finally {
        if (id === runId) setBusy(false);
      }
    }
    function schedule() {
      $inMeta.text(metaText($input.val()));
      if (timer) clearTimeout(timer);
      timer = null;
      if ($input.val().length > CODEFMT_AUTO_MAX_CHARS) {
        runId++; // drop any in-flight result for the older text
        setBusy(false);
        updateSqlOptions();
        setStatus('โค้ดยาวเกินกว่าจะจัดรูปแบบอัตโนมัติ กดปุ่ม "จัดรูปแบบ"', 'neutral');
        return;
      }
      timer = setTimeout(run, 400);
    }

    $input.on('input', schedule);
    $lang.add($indent).add($dialect).add($keyword).on('change', function () { if ($input.val().trim()) run(); else updateSqlOptions(); });
    $btnFormat.on('click', function () { run(); });

    $('#btn-codefmt-open').on('click', function () { $fileInput.trigger('click'); });
    $fileInput.on('change', function () {
      var file = $fileInput[0].files[0];
      $fileInput.val('');
      if (!file) return;
      if (file.size > CODEFMT_MAX_BYTES) { setStatus('ไฟล์ใหญ่เกิน 2 MB', 'bad'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        var m = /\.([^.]+)$/.exec(file.name);
        var extLang = m ? CODE_FORMAT_EXTS[m[1].toLowerCase()] : null;
        if (extLang) $lang.val(extLang);
        fileBase = file.name.replace(/\.[^.]+$/, '') || null;
        $input.val(String(reader.result || ''));
        $inMeta.text(metaText($input.val()));
        run();
      };
      reader.onerror = function () { setStatus('อ่านไฟล์ไม่สำเร็จ', 'bad'); };
      reader.readAsText(file);
    });
    $('#btn-codefmt-clear').on('click', function () {
      fileBase = null;
      $input.val('');
      $inMeta.text(metaText(''));
      run();
      $input.trigger('focus');
    });
    $('#btn-codefmt-copy').on('click', async function () {
      var text = $output.val();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอกแล้ว', 'good');
      } catch (err) {
        $output.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C', 'bad');
      }
    });
    $('#btn-codefmt-download').on('click', async function () {
      var text = $output.val();
      if (!text || !outputLang) return;
      var spec = CODE_FORMAT_LANGS[outputLang];
      var name = (fileBase ? fileBase + '-formatted' : 'formatted-' + fileTimestamp(new Date())) + '.' + spec.ext;
      try {
        var res = await deliverFiles([{ name: name, blob: new Blob([text], { type: spec.mime + ';charset=utf-8' }) }], name);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    });
  }

  // ---------- JSON formatter ----------
  var JSONFMT_MAX_BYTES = 5 * 1024 * 1024;
  var JSONFMT_AUTO_MAX_CHARS = 1000000;
  var JSONFMT_TABLE_MAX_ROWS = 1000; // rendered rows only; exports include every row
  var JSONFMT_PATH_MAX = 50;
  var XLSX_CELL_MAX = 32767;
  var JSONFMT_SAMPLE = '[{"id":1,"name":"Alice","email":"alice@example.com","active":true,"address":{"city":"Bangkok","zip":"10110"},"tags":["admin","dev"]},' +
    '{"id":2,"name":"Bob","email":"bob@example.com","active":false,"address":{"city":"Chiang Mai","zip":"50000"},"tags":[]},' +
    '{"id":3,"name":"Chai","email":null,"active":true,"address":{"city":"Phuket","zip":"83000"},"tags":["sales"]}]';

  // Re-indents valid JSON token by token so number literals are kept exactly
  // as written (JSON.stringify would round big integers). indent '' minifies.
  function reindentJson(text, indent) {
    var out = [];
    var depth = 0;
    var n = text.length;
    var i = 0;
    function brk(d) { return indent ? '\n' + indent.repeat(d) : ''; }
    function isWs(c) { return c === ' ' || c === '\t' || c === '\n' || c === '\r'; }
    while (i < n) {
      var ch = text.charAt(i);
      if (ch === '"') {
        var j = i + 1;
        while (j < n) {
          var c = text.charAt(j);
          if (c === '\\') j += 2;
          else if (c === '"') break;
          else j++;
        }
        out.push(text.slice(i, j + 1));
        i = j + 1;
      } else if (isWs(ch)) {
        i++;
      } else if (ch === '{' || ch === '[') {
        var close = ch === '{' ? '}' : ']';
        var k = i + 1;
        while (k < n && isWs(text.charAt(k))) k++;
        if (text.charAt(k) === close) { out.push(ch + close); i = k + 1; continue; }
        depth++;
        out.push(ch + brk(depth));
        i++;
      } else if (ch === '}' || ch === ']') {
        depth--;
        out.push(brk(depth) + ch);
        i++;
      } else if (ch === ',') {
        out.push(',' + brk(depth));
        i++;
      } else if (ch === ':') {
        out.push(indent ? ': ' : ':');
        i++;
      } else {
        var e = i + 1;
        while (e < n && !/[\s{}\[\],:"]/.test(text.charAt(e))) e++;
        out.push(text.slice(i, e));
        i = e;
      }
    }
    return out.join('');
  }

  function jsonErrorMessage(text, err) {
    var msg = (err && err.message) || '';
    var m = /line (\d+) column (\d+)/i.exec(msg);
    var where = '';
    if (m) {
      where = 'บรรทัด ' + m[1] + ' คอลัมน์ ' + m[2];
    } else if ((m = /position (\d+)/i.exec(msg))) {
      var before = text.slice(0, Number(m[1]));
      where = 'บรรทัด ' + before.split('\n').length + ' คอลัมน์ ' + (before.length - before.lastIndexOf('\n'));
    }
    return 'JSON ไม่ถูกต้อง' + (where ? ' (' + where + ')' : '') + ': ' + msg;
  }

  // Accepts fragments copied out of a larger array: a trailing comma, or
  // several comma-separated values ({...},{...}) which get wrapped in [].
  // Throws the original error so the reported position matches the input.
  function parseJsonLenient(text) {
    try {
      return { value: JSON.parse(text), text: text, fixed: '' };
    } catch (err) {
      var trimmed = text.trim().replace(/,$/, '').trim();
      if (trimmed !== text.trim()) {
        try { return { value: JSON.parse(trimmed), text: trimmed, fixed: 'ตัดจุลภาคท้ายข้อความออกให้แล้ว' }; } catch (e) { /* try wrapping next */ }
      }
      var wrapped = '[' + trimmed + ']';
      try { return { value: JSON.parse(wrapped), text: wrapped, fixed: 'ครอบ [ ] ให้เป็น array แล้ว' }; } catch (e) { /* report original */ }
      throw err;
    }
  }

  function isPlainJsonObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  // Arrays reachable from the root, offered as table sources ($ = root).
  // A null path segment means "every element" ([*]), so arrays nested inside
  // array items (e.g. value[*].items) are found and merged across parents.
  var JSONFMT_SCAN_SAMPLE = 200;
  function findJsonArrayPaths(root) {
    var paths = [];
    function objectsOf(values) {
      var out = [];
      for (var i = 0; i < values.length && out.length < JSONFMT_SCAN_SAMPLE; i++) {
        if (isPlainJsonObject(values[i])) out.push(values[i]);
      }
      return out;
    }
    function walk(objs, keys, depth) {
      if (depth > 5 || !objs.length) return;
      var seen = Object.create(null);
      var names = [];
      objs.forEach(function (o) {
        Object.keys(o).forEach(function (k) { if (!seen[k]) { seen[k] = true; names.push(k); } });
      });
      names.forEach(function (key) {
        if (paths.length >= JSONFMT_PATH_MAX) return;
        var children = objs.map(function (o) { return o[key]; });
        var arrays = children.filter(Array.isArray);
        var next = keys.concat([key]);
        if (arrays.length) {
          paths.push(next);
          var elems = [];
          arrays.forEach(function (a) { if (elems.length < JSONFMT_SCAN_SAMPLE) elems = elems.concat(a.slice(0, JSONFMT_SCAN_SAMPLE)); });
          walk(objectsOf(elems), next.concat([null]), depth + 1);
        } else {
          walk(objectsOf(children), next, depth + 1);
        }
      });
    }
    if (Array.isArray(root)) {
      paths.push([]);
      walk(objectsOf(root), [null], 0);
    } else {
      walk(objectsOf([root]), [], 0);
    }
    return paths;
  }
  function jsonPathLabel(keys) {
    return '$' + keys.map(function (k) {
      if (k === null) return '[*]';
      return /^[A-Za-z_$][\w$]*$/.test(k) ? '.' + k : '[' + JSON.stringify(k) + ']';
    }).join('');
  }
  // Returns every array element the path reaches, merged into one list.
  function jsonAtPath(root, keys) {
    var cur = [root];
    keys.forEach(function (k) {
      var next = [];
      cur.forEach(function (v) {
        if (k === null) { if (Array.isArray(v)) next.push.apply(next, v); }
        else if (isPlainJsonObject(v) && v[k] !== undefined) next.push(v[k]);
      });
      cur = next;
    });
    var out = [];
    cur.forEach(function (v) {
      if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) out.push(v[i]); }
      else out.push(v);
    });
    return out;
  }

  // Rows use null-prototype maps so keys like "__proto__" stay plain columns.
  function jsonToTable(data, flatten) {
    var items = Array.isArray(data) ? data : [data];
    var columns = [];
    var seen = Object.create(null);
    function put(row, key, v) {
      if (!seen[key]) { seen[key] = true; columns.push(key); }
      row[key] = v;
    }
    function flat(row, obj, prefix, depth) {
      Object.keys(obj).forEach(function (key) {
        var v = obj[key];
        if (flatten && depth < 10 && isPlainJsonObject(v) && Object.keys(v).length) flat(row, v, prefix + key + '.', depth + 1);
        else put(row, prefix + key, v);
      });
    }
    var rows = items.map(function (item) {
      var row = Object.create(null);
      if (isPlainJsonObject(item)) flat(row, item, '', 0);
      else put(row, '(value)', item);
      return row;
    });
    return { columns: columns, rows: rows };
  }
  function jsonCellText(v) {
    if (v === undefined) return '';
    if (v === null) return 'null';
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  }

  function initJsonFormatView() {
    var $input = $('#jsonfmt-input');
    var $output = $('#jsonfmt-output');
    var $indent = $('#jsonfmt-indent');
    var $tabs = $('#jsonfmt-tabs [role="tab"]');
    var $paneCode = $('#jsonfmt-pane-code');
    var $paneTable = $('#jsonfmt-pane-table');
    var $path = $('#jsonfmt-path');
    var $flatten = $('#jsonfmt-flatten');
    var $tableWrap = $('#jsonfmt-table-wrap');
    var $clearFilter = $('#btn-jsonfmt-clear-filter');
    var $btnDownload = $('#btn-jsonfmt-download');
    var $btnCsv = $('#btn-jsonfmt-csv');
    var $btnXlsx = $('#btn-jsonfmt-xlsx');
    var $fileInput = $('#jsonfmt-file-input');
    var $inMeta = $('#jsonfmt-input-meta');
    var $outMeta = $('#jsonfmt-output-meta');
    var $statusEl = $('#jsonfmt-status');
    var timer = null;
    var mode = 'beautify';
    var tab = 'code';
    var parsed; // undefined while the input is empty or invalid
    var arrayPaths = [];
    var table = null;
    var tableDirty = true;
    var fileBase = null;

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function metaText(text) {
      var lines = text ? text.split('\n').length : 0;
      return 'บรรทัด ' + lines.toLocaleString() + ' · ตัวอักษร ' + text.length.toLocaleString();
    }
    function indentUnit() {
      var v = $indent.val();
      return v === 'tab' ? '\t' : v === '4' ? '    ' : '  ';
    }
    function updateOutMeta() {
      if (tab === 'table') {
        var shown = table && filterCount() ? viewRows().length.toLocaleString() + ' / ' : '';
        $outMeta.text(table ? 'แถว ' + shown + table.rows.length.toLocaleString() + ' · คอลัมน์ ' + table.columns.length.toLocaleString() : 'แถว 0 · คอลัมน์ 0');
      }
      else $outMeta.text(metaText($output.val()));
    }

    function setTab(next) {
      tab = next;
      $tabs.each(function () {
        var on = $(this).data('tab') === tab;
        $(this).attr('aria-selected', on ? 'true' : 'false')
          .toggleClass('bg-accent text-accentink shadow-sm', on)
          .toggleClass('bg-transparent text-inksoft hover:text-ink hover:bg-surface', !on);
      });
      $paneCode.attr('hidden', tab !== 'code' ? true : null);
      $paneTable.attr('hidden', tab !== 'table' ? true : null);
      $btnDownload.css('display', tab === 'code' ? 'flex' : 'none');
      $btnCsv.add($btnXlsx).css('display', tab === 'table' ? 'flex' : 'none');
      if (tab === 'table' && tableDirty) renderTable();
      updateOutMeta();
    }

    function fillPathOptions() {
      var prev = $path.val();
      arrayPaths = parsed === undefined ? [] : findJsonArrayPaths(parsed);
      $path.empty();
      if (!Array.isArray(parsed)) $path.append($('<option>').val('root').text('$ (ทั้งออบเจกต์)'));
      arrayPaths.forEach(function (keys, idx) {
        $path.append($('<option>').val(String(idx)).text(jsonPathLabel(keys)));
      });
      if (prev !== null && $path.find('option').filter(function () { return this.value === prev; }).length) {
        $path.val(prev);
      } else if (!Array.isArray(parsed)) {
        // Prefer the first array of objects, e.g. {"data": [...]}.
        var best = -1;
        arrayPaths.some(function (keys, idx) {
          var arr = jsonAtPath(parsed, keys);
          if (arr.some(isPlainJsonObject)) { best = idx; return true; }
          return false;
        });
        $path.val(best !== -1 ? String(best) : 'root');
      }
      $path.prop('disabled', $path.find('option').length < 2);
    }
    function selectedTableData() {
      var v = $path.val();
      if (v === 'root' || v === null) return parsed;
      var keys = arrayPaths[Number(v)];
      return keys ? jsonAtPath(parsed, keys) : parsed;
    }

    // Excel-style column filters: col -> null-prototype set of allowed cell texts.
    var filters = Object.create(null);
    var sortState = null; // { col, dir: 1 | -1 }
    var $filterPop = null;

    function filterCount() { return Object.keys(filters).length; }
    function rowPasses(row, skipCol) {
      for (var col in filters) {
        if (col !== skipCol && !filters[col][jsonCellText(row[col])]) return false;
      }
      return true;
    }
    function isBlankCell(v) { return v === null || v === undefined || v === ''; }
    function compareCells(a, b) {
      if (typeof a === 'number' && typeof b === 'number') return a - b;
      return jsonCellText(a).localeCompare(jsonCellText(b), 'th', { numeric: true, sensitivity: 'base' });
    }
    // Indexes into table.rows after filters and sort; blanks stay last either way.
    function viewRows() {
      var idx = [];
      for (var i = 0; i < table.rows.length; i++) if (rowPasses(table.rows[i])) idx.push(i);
      if (sortState) {
        var col = sortState.col, dir = sortState.dir;
        idx.sort(function (x, y) {
          var a = table.rows[x][col], b = table.rows[y][col];
          var blank = isBlankCell(a) - isBlankCell(b);
          return blank || (compareCells(a, b) * dir) || (x - y);
        });
      }
      return idx;
    }

    function renderTable() {
      tableDirty = false;
      filters = Object.create(null);
      sortState = null;
      closeFilterPop();
      table = null;
      if (parsed !== undefined) {
        table = jsonToTable(selectedTableData(), $flatten.prop('checked'));
        if (!table.rows.length || !table.columns.length) table = null;
      }
      drawTable();
    }

    function drawTable() {
      var wrap = $tableWrap[0];
      wrap.textContent = '';
      $clearFilter.css('display', filterCount() || sortState ? 'flex' : 'none');
      if (!table) {
        wrap.appendChild($('<div>').addClass('px-4 py-3 text-[12.5px] text-inkfaint')
          .text(parsed === undefined ? 'ตารางจะแสดงที่นี่' : 'ไม่มีข้อมูลสำหรับแสดงเป็นตาราง')[0]);
        updateOutMeta();
        return;
      }
      var view = viewRows();
      // Built with textContent only; JSON values are never parsed as HTML.
      var el = document.createElement('table');
      el.className = 'jsonfmt-table';
      var thead = el.createTHead().insertRow();
      var th0 = document.createElement('th');
      th0.textContent = '#';
      thead.appendChild(th0);
      table.columns.forEach(function (col) {
        var sorted = sortState && sortState.col === col;
        var th = document.createElement('th');
        th.title = col;
        var inner = document.createElement('div');
        inner.className = 'jsonfmt-th';
        var label = document.createElement('span');
        label.textContent = col;
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'jsonfmt-filter-btn' + (filters[col] || sorted ? ' is-active' : '');
        btn.setAttribute('aria-label', 'ตัวกรองคอลัมน์ ' + col);
        btn.setAttribute('aria-haspopup', 'dialog');
        var icon = document.createElement('i');
        icon.className = 'bi ' + (filters[col] ? 'bi-funnel-fill' : sorted ? (sortState.dir === 1 ? 'bi-sort-down-alt' : 'bi-sort-up') : 'bi-caret-down-fill');
        btn.appendChild(icon);
        btn.addEventListener('click', function (e) { e.stopPropagation(); openFilterPop(col, btn); });
        inner.appendChild(label);
        inner.appendChild(btn);
        th.appendChild(inner);
        thead.appendChild(th);
      });
      var tbody = el.createTBody();
      var limit = Math.min(view.length, JSONFMT_TABLE_MAX_ROWS);
      for (var r = 0; r < limit; r++) {
        var tr = tbody.insertRow();
        var num = tr.insertCell();
        num.className = 'jsonfmt-num';
        num.textContent = String(view[r] + 1);
        var row = table.rows[view[r]];
        for (var c = 0; c < table.columns.length; c++) {
          var v = row[table.columns[c]];
          var td = tr.insertCell();
          td.textContent = jsonCellText(v);
          if (v === null || v === undefined) td.className = 'jsonfmt-null';
          else if (typeof v === 'number' || typeof v === 'boolean') td.className = 'jsonfmt-scalar';
          else if (typeof v === 'object') td.className = 'jsonfmt-nested';
        }
      }
      wrap.appendChild(el);
      if (!view.length) {
        wrap.appendChild($('<div>').addClass('px-4 py-3 text-[12.5px] text-inkfaint').text('ไม่มีแถวที่ตรงกับตัวกรอง')[0]);
      } else if (view.length > limit) {
        wrap.appendChild($('<div>').addClass('px-4 py-2 text-[12px] text-inksoft')
          .text('แสดง ' + limit.toLocaleString() + ' จาก ' + view.length.toLocaleString() + ' แถว (ดาวน์โหลด CSV/Excel ได้ครบทุกแถว)')[0]);
      }
      updateOutMeta();
    }

    function closeFilterPop() {
      if ($filterPop) { $filterPop.remove(); $filterPop = null; }
      $(document).off('.jsonfmtpop');
      $(window).off('.jsonfmtpop');
      $tableWrap.off('.jsonfmtpop');
    }
    function openFilterPop(col, anchor) {
      var reopen = $filterPop && $filterPop.data('col') === col;
      closeFilterPop();
      if (reopen) return;

      // Like Excel, the list only offers values left by the other columns' filters.
      var counts = Object.create(null);
      var values = [];
      table.rows.forEach(function (row) {
        if (!rowPasses(row, col)) return;
        var t = jsonCellText(row[col]);
        if (!(t in counts)) { counts[t] = 0; values.push({ text: t, raw: row[col] }); }
        counts[t]++;
      });
      values.sort(function (a, b) { return (isBlankCell(a.raw) - isBlankCell(b.raw)) || compareCells(a.raw, b.raw); });
      var checked = Object.create(null);
      values.forEach(function (v) { checked[v.text] = !filters[col] || !!filters[col][v.text]; });

      var LIST_MAX = 500;
      var $pop = $('<div>').addClass('jsonfmt-pop').attr({ role: 'dialog', 'aria-label': 'ตัวกรอง ' + col }).data('col', col);
      var $search = $('<input type="search">').addClass('jsonfmt-pop-search').attr({ placeholder: 'ค้นหา...', 'aria-label': 'ค้นหาค่า' });
      var $list = $('<div>').addClass('jsonfmt-pop-list');
      var $all = $('<input type="checkbox">');
      var $note = $('<div>').addClass('jsonfmt-pop-note');

      function sortBtn(dir, icon, text) {
        return $('<button type="button">').addClass('jsonfmt-pop-item')
          .toggleClass('is-active', !!(sortState && sortState.col === col && sortState.dir === dir))
          .append($('<i>').addClass('bi ' + icon), $('<span>').text(text))
          .on('click', function () {
            sortState = sortState && sortState.col === col && sortState.dir === dir ? null : { col: col, dir: dir };
            closeFilterPop();
            drawTable();
          });
      }
      function visibleValues() {
        var q = $search.val().trim().toLowerCase();
        return q ? values.filter(function (v) { return v.text.toLowerCase().indexOf(q) !== -1; }) : values;
      }
      function syncAll() {
        var vis = visibleValues();
        var on = vis.filter(function (v) { return checked[v.text]; }).length;
        $all.prop('checked', vis.length > 0 && on === vis.length).prop('indeterminate', on > 0 && on < vis.length);
      }
      function drawList() {
        $list.empty();
        var vis = visibleValues();
        vis.slice(0, LIST_MAX).forEach(function (v) {
          var $cb = $('<input type="checkbox">').prop('checked', checked[v.text]).on('change', function () {
            checked[v.text] = this.checked;
            syncAll();
          });
          var blank = v.text === '';
          $list.append($('<label>').addClass('jsonfmt-pop-row').append(
            $cb,
            $('<span>').addClass('jsonfmt-pop-val').toggleClass('is-blank', blank || v.raw === null).text(blank ? '(ว่าง)' : v.text),
            $('<span>').addClass('jsonfmt-pop-count').text(counts[v.text].toLocaleString())
          ));
        });
        $note.text(vis.length > LIST_MAX ? 'แสดง ' + LIST_MAX + ' จาก ' + vis.length.toLocaleString() + ' ค่า ใช้ช่องค้นหาเพื่อหาค่าอื่น' : (vis.length ? '' : 'ไม่พบค่า'));
        syncAll();
      }
      $all.on('change', function () {
        var on = this.checked;
        visibleValues().forEach(function (v) { checked[v.text] = on; });
        drawList();
      });
      $search.on('input', drawList);

      var $ok = $('<button type="button">').addClass('jsonfmt-pop-ok').text('ตกลง').on('click', function () {
        var q = $search.val().trim();
        // With a search term, Excel keeps only the ticked values that match it.
        var keep = (q ? visibleValues() : values).filter(function (v) { return checked[v.text]; });
        if (!q && keep.length === values.length) {
          delete filters[col];
        } else {
          var set = Object.create(null);
          keep.forEach(function (v) { set[v.text] = true; });
          filters[col] = set;
        }
        closeFilterPop();
        drawTable();
      });
      var $cancel = $('<button type="button">').addClass('jsonfmt-pop-cancel').text('ยกเลิก').on('click', closeFilterPop);
      var $clearCol = $('<button type="button">').addClass('jsonfmt-pop-item').prop('disabled', !filters[col])
        .append($('<i>').addClass('bi bi-funnel'), $('<span>').text('ล้างตัวกรองคอลัมน์นี้'))
        .on('click', function () { delete filters[col]; closeFilterPop(); drawTable(); });

      $pop.append(
        sortBtn(1, 'bi-sort-down-alt', 'เรียง A → Z / น้อย → มาก'),
        sortBtn(-1, 'bi-sort-up', 'เรียง Z → A / มาก → น้อย'),
        $clearCol,
        $('<div>').addClass('jsonfmt-pop-sep'),
        $search,
        $('<label>').addClass('jsonfmt-pop-row jsonfmt-pop-allrow').append($all, $('<span>').text('(เลือกทั้งหมด)')),
        $list,
        $note,
        $('<div>').addClass('jsonfmt-pop-actions').append($cancel, $ok)
      );
      $('body').append($pop);
      $filterPop = $pop;
      drawList();

      var r = anchor.getBoundingClientRect();
      var w = $pop.outerWidth();
      var h = $pop.outerHeight();
      var left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
      var top = r.bottom + 4;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
      $pop.css({ left: left + 'px', top: top + 'px' });
      $search.trigger('focus');

      $(document).on('mousedown.jsonfmtpop', function (e) {
        if (!$pop[0].contains(e.target) && !anchor.contains(e.target)) closeFilterPop();
      }).on('keydown.jsonfmtpop', function (e) {
        if (e.key === 'Escape') { closeFilterPop(); anchor.focus(); }
        else if (e.key === 'Enter' && $pop[0].contains(e.target)) { e.preventDefault(); $ok.trigger('click'); }
      });
      $(window).on('resize.jsonfmtpop scroll.jsonfmtpop', closeFilterPop);
      $tableWrap.on('scroll.jsonfmtpop', closeFilterPop);
    }

    function run() {
      if (timer) { clearTimeout(timer); timer = null; }
      var text = $input.val().replace(/^﻿/, '');
      tableDirty = true;
      if (!text.trim()) {
        parsed = undefined;
        $output.val('');
        setStatus('', 'neutral');
      } else {
        try {
          var res = parseJsonLenient(text);
          parsed = res.value;
          $output.val(reindentJson(res.text, mode === 'minify' ? '' : indentUnit()));
          setStatus((mode === 'minify' ? 'Minify แล้ว' : 'Beautify แล้ว') + (res.fixed ? ' (' + res.fixed + ')' : ''), 'good');
        } catch (err) {
          parsed = undefined;
          $output.val('');
          setStatus(jsonErrorMessage(text, err), 'bad');
        }
      }
      fillPathOptions();
      if (tab === 'table') renderTable();
      updateOutMeta();
    }
    function schedule() {
      $inMeta.text(metaText($input.val()));
      if (timer) clearTimeout(timer);
      timer = null;
      if ($input.val().length > JSONFMT_AUTO_MAX_CHARS) {
        setStatus('JSON ยาวเกินกว่าจะจัดรูปแบบอัตโนมัติ กดปุ่ม "Beautify" หรือ "Minify"', 'neutral');
        return;
      }
      timer = setTimeout(run, 400);
    }
    function loadText(text) {
      $input.val(text);
      $inMeta.text(metaText(text));
      run();
    }

    $input.on('input', schedule);
    $indent.on('change', function () { if (mode === 'beautify' && $input.val().trim()) run(); });
    $('#btn-jsonfmt-beautify').on('click', function () { mode = 'beautify'; run(); });
    $('#btn-jsonfmt-minify').on('click', function () { mode = 'minify'; run(); });
    $tabs.on('click', function () { setTab($(this).data('tab')); });
    $path.add($flatten).on('change', function () { renderTable(); updateOutMeta(); });
    $clearFilter.on('click', function () {
      filters = Object.create(null);
      sortState = null;
      closeFilterPop();
      drawTable();
    });

    $('#btn-jsonfmt-sample').on('click', function () {
      fileBase = null;
      mode = 'beautify';
      loadText(JSONFMT_SAMPLE);
    });
    $('#btn-jsonfmt-open').on('click', function () { $fileInput.trigger('click'); });
    $fileInput.on('change', function () {
      var file = $fileInput[0].files[0];
      $fileInput.val('');
      if (!file) return;
      if (file.size > JSONFMT_MAX_BYTES) { setStatus('ไฟล์ใหญ่เกิน 5 MB', 'bad'); return; }
      file.text().then(function (text) {
        fileBase = file.name.replace(/\.[^.]+$/, '') || null;
        loadText(text);
      }).catch(function () {
        setStatus('อ่านไฟล์ไม่สำเร็จ', 'bad');
      });
    });
    $('#btn-jsonfmt-clear').on('click', function () {
      fileBase = null;
      loadText('');
      $input.trigger('focus');
    });

    function tableToAoa(forCsv) {
      var aoa = [table.columns.slice()];
      // Exports follow the current filters and sort, like copying a filtered range in Excel.
      viewRows().map(function (i) { return table.rows[i]; }).forEach(function (row) {
        aoa.push(table.columns.map(function (col) {
          var v = row[col];
          if (v === undefined || v === null) return '';
          if (typeof v === 'number' || typeof v === 'boolean') return v;
          var s = typeof v === 'object' ? JSON.stringify(v) : v;
          // Neutralize spreadsheet formulas in exported text (CSV injection).
          if (forCsv && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
          return s.length > XLSX_CELL_MAX ? s.slice(0, XLSX_CELL_MAX) : s;
        }));
      });
      return aoa;
    }
    function csvField(v) {
      var s = String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }
    function outName(ext) {
      return (fileBase ? fileBase + (ext === 'json' ? '-formatted' : '') : 'json-' + fileTimestamp(new Date())) + '.' + ext;
    }
    async function save(name, blob) {
      try {
        var res = await deliverFiles([{ name: name, blob: blob }], name);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    }

    $('#btn-jsonfmt-copy').on('click', async function () {
      var text;
      if (tab === 'table') {
        if (!table || !table.rows.length) return;
        text = tableToAoa(false).map(function (r) {
          return r.map(function (v) { return String(v).replace(/[\t\r\n]+/g, ' '); }).join('\t');
        }).join('\n');
      } else {
        text = $output.val();
      }
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus(tab === 'table' ? 'คัดลอกตารางแล้ว วางใน Excel / Google Sheets ได้ทันที' : 'คัดลอกแล้ว', 'good');
      } catch (err) {
        if (tab === 'code') $output.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้', 'bad');
      }
    });
    $btnDownload.on('click', function () {
      var text = $output.val();
      if (!text) return;
      save(outName('json'), new Blob([text], { type: 'application/json;charset=utf-8' }));
    });
    $btnCsv.on('click', function () {
      if (!table || !table.rows.length) return;
      var csv = tableToAoa(true).map(function (r) { return r.map(csvField).join(','); }).join('\r\n');
      // BOM so Excel opens Thai text as UTF-8.
      save(outName('csv'), new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    });
    $btnXlsx.on('click', function () {
      if (!table || !table.rows.length) return;
      if (!window.XLSX) { setStatus('ไม่สามารถโหลดไลบรารีสร้างไฟล์ Excel ได้ ลองรีเฟรชหน้านี้', 'bad'); return; }
      var wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(tableToAoa(false)), 'Sheet1');
      var out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
      save(outName('xlsx'), new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    });

    setTab('code');
    fillPathOptions();
  }

  // ---------- Convert case ----------
  // Only letters with case change; Thai and other caseless scripts pass through.
  var CASE_WORD_RE = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu;
  // Short words kept lowercase in Title Case unless first or last.
  var TITLE_MINOR_WORDS = ['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'at', 'by', 'in', 'of', 'off', 'on', 'per', 'to', 'up', 'via', 'vs', 'from', 'into', 'onto', 'with', 'over'];

  function capitalizeWord(w) {
    var chars = Array.from(w.toLowerCase());
    for (var i = 0; i < chars.length; i++) {
      if (/\p{L}/u.test(chars[i])) { chars[i] = chars[i].toUpperCase(); break; }
    }
    return chars.join('');
  }
  var CASE_CONVERTERS = {
    lower: function (t) { return t.toLowerCase(); },
    upper: function (t) { return t.toUpperCase(); },
    capitalized: function (t) { return t.replace(CASE_WORD_RE, capitalizeWord); },
    sentence: function (t) {
      var start = true;
      var out = t.toLowerCase().replace(/[\s\S]/gu, function (ch) {
        if (/[.!?]/.test(ch) || ch === '\n') { start = true; return ch; }
        if (start && /\p{L}/u.test(ch)) { start = false; return ch.toUpperCase(); }
        if (start && /[\p{N}]/u.test(ch)) start = false;
        return ch;
      });
      // Standalone English "I" and its contractions stay capitalized.
      return out.replace(/(^|[^\p{L}\p{N}])i(?=$|[^\p{L}\p{N}'’]|['’](?:m|d|ll|ve)\b)/gu, '$1I');
    },
    title: function (t) {
      var words = [];
      t.replace(CASE_WORD_RE, function (w, offset) { words.push(offset); return w; });
      var first = words.length ? words[0] : -1;
      var last = words.length ? words[words.length - 1] : -1;
      return t.replace(CASE_WORD_RE, function (w, offset) {
        var lower = w.toLowerCase();
        // Capitalize after a colon or dash as well, e.g. "Part 2: The End".
        var prev = t.slice(Math.max(0, offset - 40), offset);
        var lineStart = /\n[^\S\n]*$/.test(prev) || (offset === prev.length && /^[^\S\n]*$/.test(prev));
        var boundary = offset === first || offset === last || lineStart || /[:–—-]\s*$/.test(prev);
        if (!boundary && TITLE_MINOR_WORDS.indexOf(lower) !== -1) return lower;
        return capitalizeWord(w);
      });
    },
    alternating: function (t) {
      var n = 0;
      return Array.from(t).map(function (ch) {
        if (ch.toLowerCase() === ch.toUpperCase()) return ch;
        return (n++ % 2) ? ch.toUpperCase() : ch.toLowerCase();
      }).join('');
    },
    inverse: function (t) {
      return Array.from(t).map(function (ch) {
        var up = ch.toUpperCase();
        return ch === up ? ch.toLowerCase() : up;
      }).join('');
    }
  };

  function initConvertCaseView() {
    var $text = $('#case-text');
    var $meta = $('#case-meta');
    var $statusEl = $('#case-status');
    var $buttons = $('#case-buttons button');

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function countWords(text) {
      if (diffWordSegmenter) {
        var n = 0;
        var it = diffWordSegmenter.segment(text)[Symbol.iterator]();
        for (var r = it.next(); !r.done; r = it.next()) if (r.value.isWordLike) n++;
        return n;
      }
      return (text.match(CASE_WORD_RE) || []).length;
    }
    function updateMeta() {
      var text = $text.val();
      var lines = text ? text.split('\n').length : 0;
      $meta.text('ตัวอักษร ' + Array.from(text).length.toLocaleString() + ' · คำ ' + countWords(text).toLocaleString() + ' · บรรทัด ' + lines.toLocaleString());
    }
    function setActive(mode) {
      $buttons.each(function () {
        var on = $(this).data('case') === mode;
        $(this).toggleClass('bg-accent text-accentink border-accent', on)
          .toggleClass('bg-surface text-ink border-line hover:border-accent hover:text-accentdeep', !on);
      });
    }

    $buttons.addClass('px-3 py-2.5 rounded-xl border text-[13px] font-bold cursor-pointer shadow-sm transition-colors duration-150 truncate');
    setActive(null);

    $buttons.on('click', function () {
      var mode = $(this).data('case');
      var el = $text[0];
      var src = el.value;
      if (!src) { setStatus('ยังไม่มีข้อความ', 'bad'); return; }
      var out = CASE_CONVERTERS[mode](src);
      if (out !== src) {
        // Replace through the editing API so Ctrl+Z can undo the conversion.
        el.focus();
        el.select();
        if (!document.execCommand || !document.execCommand('insertText', false, out)) el.value = out;
        el.setSelectionRange(0, 0);
        el.scrollTop = 0;
      }
      updateMeta();
      setActive(mode);
      setStatus('แปลงเป็น ' + $(this).text() + ' แล้ว (กด Ctrl+Z เพื่อย้อนกลับ)', 'good');
    });
    $text.on('input', function () {
      updateMeta();
      setActive(null);
      setStatus('', 'neutral');
    });

    $('#btn-case-copy').on('click', async function () {
      var text = $text.val();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setStatus('คัดลอกแล้ว', 'good');
      } catch (err) {
        $text.trigger('select');
        setStatus('ไม่สามารถคัดลอกอัตโนมัติได้ ข้อความถูกเลือกไว้แล้ว กด Ctrl+C', 'bad');
      }
    });
    $('#btn-case-download').on('click', async function () {
      var text = $text.val();
      if (!text) return;
      var name = 'text-' + fileTimestamp(new Date()) + '.txt';
      try {
        var res = await deliverFiles([{ name: name, blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }], name);
        setStatus(res.status === 'saved' ? 'บันทึกไฟล์สำเร็จ' : 'ส่งไฟล์เรียบร้อย', 'good');
      } catch (err) {
        setStatus(describeDownloadError(err), err && err.code === 'declined' ? 'neutral' : 'bad');
      }
    });
    $('#btn-case-clear').on('click', function () {
      $text.val('');
      updateMeta();
      setActive(null);
      setStatus('', 'neutral');
      $text.trigger('focus');
    });
    updateMeta();
  }

  // ---------- Text compare ----------
  // Line diff first, then a word-level diff inside each changed line pair.
  // Everything is rendered with text nodes, never innerHTML, since the
  // compared text is arbitrary user input.
  var DIFF_MAX_EDITS = 2000; // Myers keeps one snapshot per edit step, memory grows ~D^2
  var DIFF_MAX_LINES = 50000;
  var DIFF_MAX_FILE_BYTES = 5 * 1024 * 1024;
  var DIFF_CONTEXT = 3;
  var DIFF_INLINE_MAX_TOKENS = 4000;

  // Myers O(ND) diff over two arrays of keys. Returns ops in order:
  // {t:'=', a, b} | {t:'-', a} | {t:'+', b}, or null past maxEdits.
  function myersDiff(a, b, maxEdits) {
    var n = a.length;
    var m = b.length;
    var start = 0;
    while (start < n && start < m && a[start] === b[start]) start++;
    var endA = n;
    var endB = m;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    var N = endA - start;
    var M = endB - start;
    var limit = Math.min(N + M, maxEdits);
    var off = limit + 1;
    var v = new Int32Array(2 * limit + 3);
    var trace = [];
    var found = -1;
    for (var d = 0; d <= limit && found < 0; d++) {
      trace.push(v.slice(off - d, off + d + 1));
      for (var k = -d; k <= d; k += 2) {
        var x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        var y = x - k;
        while (x < N && y < M && a[start + x] === b[start + y]) { x++; y++; }
        v[off + k] = x;
        if (x >= N && y >= M) { found = d; break; }
      }
    }
    if (found < 0) return null;

    var mid = [];
    var cx = N;
    var cy = M;
    for (var dd = found; dd > 0; dd--) {
      var snap = trace[dd];
      var ck = cx - cy;
      var prevK = (ck === -dd || (ck !== dd && snap[ck - 1 + dd] < snap[ck + 1 + dd])) ? ck + 1 : ck - 1;
      var prevX = snap[prevK + dd];
      var prevY = prevX - prevK;
      while (cx > prevX && cy > prevY) { mid.push({ t: '=', a: start + cx - 1, b: start + cy - 1 }); cx--; cy--; }
      if (cx === prevX) mid.push({ t: '+', b: start + cy - 1 });
      else mid.push({ t: '-', a: start + cx - 1 });
      cx = prevX;
      cy = prevY;
    }
    while (cx > 0 && cy > 0) { mid.push({ t: '=', a: start + cx - 1, b: start + cy - 1 }); cx--; cy--; }

    var ops = [];
    for (var i = 0; i < start; i++) ops.push({ t: '=', a: i, b: i });
    for (var j = mid.length - 1; j >= 0; j--) ops.push(mid[j]);
    for (var s = 0; s < n - endA; s++) ops.push({ t: '=', a: endA + s, b: endB + s });
    return ops;
  }

  // Word tokens; Intl.Segmenter also splits Thai, which has no spaces between words.
  var diffWordSegmenter = null;
  var diffGraphemeSegmenter = null;
  try {
    if (window.Intl && Intl.Segmenter) {
      diffWordSegmenter = new Intl.Segmenter('th', { granularity: 'word' });
      diffGraphemeSegmenter = new Intl.Segmenter('th', { granularity: 'grapheme' });
    }
  } catch (e) { diffWordSegmenter = null; diffGraphemeSegmenter = null; }
  function segmentAll(segmenter, text) {
    var out = [];
    var it = segmenter.segment(text)[Symbol.iterator]();
    for (var r = it.next(); !r.done; r = it.next()) out.push(r.value.segment);
    return out;
  }
  function diffTokens(text) {
    if (diffWordSegmenter) return segmentAll(diffWordSegmenter, text);
    return text.match(/\s+|[A-Za-z0-9_]+|[\s\S]/g) || [];
  }
  // Grapheme clusters keep Thai vowel/tone marks attached to their consonant.
  function diffGraphemes(text) {
    if (diffGraphemeSegmenter) return segmentAll(diffGraphemeSegmenter, text);
    return Array.from(text);
  }

  function initTextCompareView() {
    var $left = $('#textcmp-left');
    var $right = $('#textcmp-right');
    var $leftMeta = $('#textcmp-left-meta');
    var $rightMeta = $('#textcmp-right-meta');
    var $optCase = $('#textcmp-opt-case');
    var $optSpace = $('#textcmp-opt-space');
    var $fileInput = $('#textcmp-file-input');
    var $statusEl = $('#textcmp-status');
    var $resultPanel = $('#textcmp-result-panel');
    var $result = $('#textcmp-result');
    var $same = $('#textcmp-same');
    var $diffHead = $('#textcmp-diff-head');
    var $removed = $('#textcmp-removed');
    var $added = $('#textcmp-added');
    var last = null; // { ops, aLines, bLines }
    var fileTarget = null;
    var timer = null;

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function lineKey(s) {
      if ($optSpace.prop('checked')) s = s.replace(/\s+/g, '');
      if ($optCase.prop('checked')) s = s.toLowerCase();
      return s;
    }
    function splitLines(text) {
      return text.split(/\r\n|\r|\n/);
    }
    function updateMeta($ta, $meta) {
      var text = $ta.val();
      var lines = text ? splitLines(text).length : 0;
      $meta.text('บรรทัด ' + lines.toLocaleString() + ' · ตัวอักษร ' + text.length.toLocaleString());
    }

    function el(tag, cls, text) {
      var node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function appendSegments(parent, segs) {
      var buf = '';
      var changed = false;
      function flush() {
        if (buf) parent.appendChild(changed ? el('mark', '', buf) : document.createTextNode(buf));
        buf = '';
      }
      segs.forEach(function (s) {
        if (!s.text) return;
        if (s.filler) { flush(); parent.appendChild(el('span', 'diff-gap', s.text)); return; }
        if (s.changed !== changed) { flush(); changed = s.changed; }
        buf += s.text;
      });
      flush();
    }
    // One side of an aligned row: kind '=' | '-' | '+' | '' (filler).
    function appendCell(row, kind, no, content, split) {
      var cls = kind === '-' ? ' diff-del' : kind === '+' ? ' diff-ins' : kind === '' ? ' diff-empty' : '';
      row.appendChild(el('span', 'diff-num' + cls + (split ? ' diff-split' : ''), no === null ? '' : String(no)));
      var text = el('span', 'diff-text' + cls);
      if (content === null) text.textContent = '';
      else if (typeof content === 'string') text.textContent = content || ' ';
      else appendSegments(text, content);
      row.appendChild(text);
    }
    function makeRow(left, right) {
      var row = el('div', 'diff-row');
      appendCell(row, left.kind, left.no, left.content, false);
      appendCell(row, right.kind, right.no, right.content, true);
      return row;
    }

    // Word diff, then a character diff inside each replaced word run, so
    // "aaaa" -> "aaaabaaa" highlights only "baaa" instead of the whole word.
    function tokenKeyFn() {
      var ignoreSpace = $optSpace.prop('checked');
      var ignoreCase = $optCase.prop('checked');
      return function (t) {
        if (ignoreSpace && !/\S/.test(t)) return '';
        return ignoreCase ? t.toLowerCase() : t;
      };
    }
    function charSegments(aText, bText, key) {
      var aG = diffGraphemes(aText);
      var bG = diffGraphemes(bText);
      if (aG.length + bG.length > DIFF_INLINE_MAX_TOKENS) return null;
      var ops = myersDiff(aG.map(key), bG.map(key), DIFF_MAX_EDITS);
      if (!ops) return null;
      var same = 0;
      ops.forEach(function (o) { if (o.t === '=') same++; });
      // Mostly-different words read better highlighted whole.
      if (same * 2 < (aG.length + bG.length) * 0.5) return null;
      var a = [];
      var b = [];
      ops.forEach(function (o) {
        if (o.t === '=') { a.push({ text: aG[o.a], changed: false }); b.push({ text: bG[o.b], changed: false }); }
        else if (o.t === '-') a.push({ text: aG[o.a], changed: true });
        else b.push({ text: bG[o.b], changed: true });
      });
      return { a: a, b: b };
    }
    function spaces(n) { return new Array(n + 1).join(' '); }
    function segmentsLength(segs) {
      var n = 0;
      for (var i = 0; i < segs.length; i++) n += segs[i].text.length;
      return n;
    }
    function inlineSegments(aText, bText) {
      var aTok = diffTokens(aText);
      var bTok = diffTokens(bText);
      if (aTok.length + bTok.length > DIFF_INLINE_MAX_TOKENS) return null;
      var key = tokenKeyFn();
      var ops = myersDiff(aTok.map(key), bTok.map(key), DIFF_MAX_EDITS);
      if (!ops) return null;
      var a = [];
      var b = [];
      var delRun = '';
      var insRun = '';
      // After a change run the shorter side is padded with a blank gap, so the
      // text that follows starts in the same column on both sides again.
      function flush(align) {
        if (!delRun && !insRun) return;
        var fine = delRun && insRun ? charSegments(delRun, insRun, key) : null;
        if (fine) { a = a.concat(fine.a); b = b.concat(fine.b); }
        else {
          if (delRun) a.push({ text: delRun, changed: true });
          if (insRun) b.push({ text: insRun, changed: true });
        }
        delRun = '';
        insRun = '';
        if (!align) return;
        var gap = segmentsLength(a) - segmentsLength(b);
        if (gap > 0) b.push({ text: spaces(gap), filler: true });
        else if (gap < 0) a.push({ text: spaces(-gap), filler: true });
      }
      ops.forEach(function (o) {
        if (o.t === '=') {
          flush(true);
          a.push({ text: aTok[o.a], changed: false });
          b.push({ text: bTok[o.b], changed: false });
        } else if (o.t === '-') delRun += aTok[o.a];
        else insRun += bTok[o.b];
      });
      flush(false); // nothing follows the last run, so no padding needed
      return { a: a, b: b };
    }

    // Groups ops into equal runs and change blocks (deletions + insertions).
    function buildBlocks(ops) {
      var blocks = [];
      var i = 0;
      while (i < ops.length) {
        if (ops[i].t === '=') {
          var eq = [];
          while (i < ops.length && ops[i].t === '=') eq.push(ops[i++]);
          blocks.push({ type: 'eq', ops: eq });
        } else {
          var dels = [];
          var ins = [];
          while (i < ops.length && ops[i].t !== '=') {
            if (ops[i].t === '-') dels.push(ops[i]); else ins.push(ops[i]);
            i++;
          }
          blocks.push({ type: 'chg', dels: dels, ins: ins });
        }
      }
      return blocks;
    }

    function renderEqRows(frag, ops) {
      ops.forEach(function (o) {
        frag.appendChild(makeRow(
          { kind: '=', no: o.a + 1, content: last.aLines[o.a] },
          { kind: '=', no: o.b + 1, content: last.bLines[o.b] }
        ));
      });
    }
    function renderFold(frag, ops) {
      var btn = el('button', 'diff-fold', '··· ' + ops.length.toLocaleString() + ' บรรทัดที่เหมือนกัน (กดเพื่อแสดง)');
      btn.type = 'button';
      btn.addEventListener('click', function () {
        var sub = document.createDocumentFragment();
        renderEqRows(sub, ops);
        btn.replaceWith(sub);
      });
      frag.appendChild(btn);
    }

    function render() {
      if (!last) return;
      var frag = document.createDocumentFragment();
      var blocks = buildBlocks(last.ops);
      var dels = 0;
      var ins = 0;
      blocks.forEach(function (blk, idx) {
        if (blk.type === 'eq') {
          var ops = blk.ops;
          var head = idx === 0 ? 0 : DIFF_CONTEXT;
          var tail = idx === blocks.length - 1 ? 0 : DIFF_CONTEXT;
          if (ops.length <= head + tail + 1) { renderEqRows(frag, ops); return; }
          renderEqRows(frag, ops.slice(0, head));
          renderFold(frag, ops.slice(head, ops.length - tail));
          renderEqRows(frag, ops.slice(ops.length - tail));
          return;
        }
        dels += blk.dels.length;
        ins += blk.ins.length;
        // Pair the n-th removed line with the n-th added line on one row.
        var rows = Math.max(blk.dels.length, blk.ins.length);
        for (var p = 0; p < rows; p++) {
          var d = blk.dels[p];
          var n = blk.ins[p];
          var segs = d && n ? inlineSegments(last.aLines[d.a], last.bLines[n.b]) : null;
          frag.appendChild(makeRow(
            d ? { kind: '-', no: d.a + 1, content: segs ? segs.a : last.aLines[d.a] } : { kind: '', no: null, content: null },
            n ? { kind: '+', no: n.b + 1, content: segs ? segs.b : last.bLines[n.b] } : { kind: '', no: null, content: null }
          ));
        }
      });
      $result.empty()[0].appendChild(frag);

      var same = !dels && !ins;
      $same.attr('hidden', !same);
      $diffHead.attr('hidden', same);
      $result.attr('hidden', same);
      $removed.text(same ? '' : dels.toLocaleString() + ' บรรทัดที่ลบ/แก้');
      $added.text(same ? '' : ins.toLocaleString() + ' บรรทัดที่เพิ่ม/แก้');
      $resultPanel.removeAttr('hidden');
    }

    function run() {
      timer = null;
      var aText = $left.val();
      var bText = $right.val();
      if (!aText && !bText) {
        last = null;
        $result.empty();
        $resultPanel.attr('hidden', true);
        setStatus('', 'neutral');
        return;
      }
      var aLines = splitLines(aText);
      var bLines = splitLines(bText);
      if (aLines.length > DIFF_MAX_LINES || bLines.length > DIFF_MAX_LINES) {
        setStatus('ข้อความยาวเกิน ' + DIFF_MAX_LINES.toLocaleString() + ' บรรทัด', 'bad');
        return;
      }
      var ops = myersDiff(aLines.map(lineKey), bLines.map(lineKey), DIFF_MAX_EDITS);
      if (!ops) {
        setStatus('ข้อความสองชุดต่างกันมากเกินไป (เกิน ' + DIFF_MAX_EDITS.toLocaleString() + ' บรรทัด) จึงเปรียบเทียบไม่ได้', 'bad');
        return;
      }
      last = { ops: ops, aLines: aLines, bLines: bLines };
      setStatus('', 'neutral');
      render();
    }
    // Longer text waits a little longer so typing stays responsive.
    function scheduleRun() {
      if (timer) clearTimeout(timer);
      var size = $left.val().length + $right.val().length;
      timer = setTimeout(run, size > 200000 ? 600 : 200);
    }

    $left.on('input', function () { updateMeta($left, $leftMeta); scheduleRun(); });
    $right.on('input', function () { updateMeta($right, $rightMeta); scheduleRun(); });
    $optCase.add($optSpace).on('change', run);
    $('#btn-textcmp-swap').on('click', function () {
      var tmp = $left.val();
      $left.val($right.val());
      $right.val(tmp);
      updateMeta($left, $leftMeta);
      updateMeta($right, $rightMeta);
      run();
    });
    $('#btn-textcmp-clear').on('click', function () {
      $left.val('');
      $right.val('');
      updateMeta($left, $leftMeta);
      updateMeta($right, $rightMeta);
      run();
    });

    $('.textcmp-open').on('click', function () {
      fileTarget = $(this).data('target') === 'right' ? 'right' : 'left';
      $fileInput.trigger('click');
    });
    $fileInput.on('change', function () {
      var file = $fileInput[0].files[0];
      $fileInput.val('');
      if (!file || !fileTarget) return;
      if (file.size > DIFF_MAX_FILE_BYTES) { setStatus('ไฟล์ใหญ่เกิน 5 MB', 'bad'); return; }
      var $ta = fileTarget === 'right' ? $right : $left;
      var $meta = fileTarget === 'right' ? $rightMeta : $leftMeta;
      file.text().then(function (text) {
        $ta.val(text);
        updateMeta($ta, $meta);
        run();
      }).catch(function () {
        setStatus('อ่านไฟล์ไม่สำเร็จ', 'bad');
      });
    });
  }

  // ---------- Database compare (SQL Server schema) ----------
  // No database connection: the user picks a schema file per side (an SSMS
  // "Generate Scripts" file or the DBCMP_EXTRACT_SQL result) and the
  // CREATE/ALTER scripts are built here. Extracts are untrusted input, so the UI only uses text nodes and
  // every lookup map is prototype-less.
  var DBCMP_MAX_FILE_BYTES = 50 * 1024 * 1024;
  // Column/index/check subqueries are shared by tables and table types; objId is the owning object_id expression.
  function dbcmpColumnsSql(objId) {
    return [
      '    (SELECT c.column_id AS [id], c.name AS [name], ty.name AS [type], SCHEMA_NAME(ty.schema_id) AS [typeSchema],',
      '        ty.is_user_defined AS [udt], c.max_length AS [len], c.precision AS [prec], c.scale AS [scale],',
      '        c.is_nullable AS [nullable], c.collation_name AS [collation], c.is_identity AS [identity],',
      '        CONVERT(VARCHAR(40), ic.seed_value) AS [seed], CONVERT(VARCHAR(40), ic.increment_value) AS [incr],',
      '        cc.definition AS [computed], cc.is_persisted AS [persisted],',
      '        dc.name AS [dfName], dc.definition AS [dfDef], dc.is_system_named AS [dfSys]',
      '      FROM sys.columns c',
      '      JOIN sys.types ty ON ty.user_type_id = c.user_type_id',
      '      LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id',
      '      LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id',
      '      LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id',
      '      WHERE c.object_id = ' + objId,
      '      ORDER BY c.column_id FOR JSON PATH) AS [columns],'
    ];
  }
  function dbcmpIndexesSql(objId) {
    return [
      '    (SELECT i.name AS [name], i.type_desc AS [kind], i.is_unique AS [unique],',
      '        i.is_primary_key AS [pk], i.is_unique_constraint AS [uq], i.filter_definition AS [filter],',
      '        ISNULL(k.is_system_named, 0) AS [sys],',
      '        (SELECT c.name AS [name], ic.is_descending_key AS [desc], ic.is_included_column AS [inc]',
      '          FROM sys.index_columns ic',
      '          JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id',
      '          WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id',
      '          ORDER BY ic.is_included_column, ic.key_ordinal, ic.index_column_id FOR JSON PATH) AS [cols]',
      '      FROM sys.indexes i',
      '      LEFT JOIN sys.key_constraints k ON k.parent_object_id = i.object_id AND k.unique_index_id = i.index_id',
      '      WHERE i.object_id = ' + objId + ' AND i.type IN (1, 2) AND i.is_hypothetical = 0',
      '      ORDER BY i.index_id FOR JSON PATH) AS [indexes],'
    ];
  }
  function dbcmpChecksSql(objId) {
    return [
      '    (SELECT ck.name AS [name], ck.definition AS [def], ck.is_system_named AS [sys],',
      '        COL_NAME(ck.parent_object_id, NULLIF(ck.parent_column_id, 0)) AS [col]',
      '      FROM sys.check_constraints ck',
      '      WHERE ck.parent_object_id = ' + objId,
      '      ORDER BY ck.name FOR JSON PATH) AS [checks],'
    ];
  }
  var DBCMP_EXTRACT_SQL = [].concat(
    [
      '-- Schema extract for Toolbox DB Compare (SQL Server 2016+).',
      '-- Read-only: selects from catalog views only. Needs VIEW DEFINITION on the database.',
      'SET NOCOUNT ON;',
      'DECLARE @json NVARCHAR(MAX) = (',
      'SELECT',
      '  DB_NAME() AS [db],',
      '  CONVERT(VARCHAR(19), SYSDATETIME(), 126) AS [at],',
      "  CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128)) AS [version],",
      "  CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS NVARCHAR(128)) AS [collation],",
      '  (SELECT s.name AS [name] FROM sys.schemas s',
      '    WHERE s.schema_id > 4 AND s.schema_id < 16384',
      '    ORDER BY s.name FOR JSON PATH) AS [schemas],',
      '  (SELECT SCHEMA_NAME(sq.schema_id) AS [schema], sq.name AS [name], ty.name AS [type],',
      '      SCHEMA_NAME(ty.schema_id) AS [typeSchema], ty.is_user_defined AS [udt], sq.precision AS [prec], sq.scale AS [scale],',
      '      CONVERT(VARCHAR(40), sq.start_value) AS [start], CONVERT(VARCHAR(40), sq.increment) AS [incr],',
      '      CONVERT(VARCHAR(40), sq.minimum_value) AS [min], CONVERT(VARCHAR(40), sq.maximum_value) AS [max],',
      '      sq.is_cycling AS [cycle], sq.is_cached AS [cached], sq.cache_size AS [cacheSize]',
      '    FROM sys.sequences sq',
      '    JOIN sys.types ty ON ty.user_type_id = sq.user_type_id',
      '    WHERE sq.is_ms_shipped = 0',
      '    ORDER BY SCHEMA_NAME(sq.schema_id), sq.name FOR JSON PATH) AS [sequences],',
      '  (SELECT SCHEMA_NAME(tt.schema_id) AS [schema], tt.name AS [name],'
    ],
    dbcmpColumnsSql('tt.type_table_object_id'),
    dbcmpIndexesSql('tt.type_table_object_id'),
    dbcmpChecksSql('tt.type_table_object_id'),
    [
      '    (SELECT OBJECT_SCHEMA_NAME(u.id) AS [schema], OBJECT_NAME(u.id) AS [name]',
      '      FROM (SELECT d.referencing_id AS id FROM sys.sql_expression_dependencies d',
      '              WHERE d.referenced_class = 6 AND d.referenced_id = tt.user_type_id',
      '            UNION SELECT p.object_id FROM sys.parameters p WHERE p.user_type_id = tt.user_type_id) u',
      '      FOR JSON PATH) AS [usedBy]',
      '    FROM sys.table_types tt',
      '    WHERE tt.is_user_defined = 1',
      '    ORDER BY SCHEMA_NAME(tt.schema_id), tt.name FOR JSON PATH) AS [tableTypes],',
      '  (SELECT SCHEMA_NAME(t.schema_id) AS [schema], t.name AS [name],'
    ],
    dbcmpColumnsSql('t.object_id'),
    dbcmpIndexesSql('t.object_id'),
    dbcmpChecksSql('t.object_id'),
    [
      '    (SELECT fk.name AS [name], fk.is_system_named AS [sys],',
      '        SCHEMA_NAME(rt.schema_id) AS [refSchema], rt.name AS [refTable],',
      '        fk.delete_referential_action_desc AS [onDelete], fk.update_referential_action_desc AS [onUpdate],',
      '        (SELECT pc.name AS [col], rc.name AS [ref]',
      '          FROM sys.foreign_key_columns fkc',
      '          JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id',
      '          JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id',
      '          WHERE fkc.constraint_object_id = fk.object_id',
      '          ORDER BY fkc.constraint_column_id FOR JSON PATH) AS [cols]',
      '      FROM sys.foreign_keys fk',
      '      JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id',
      '      WHERE fk.parent_object_id = t.object_id',
      '      ORDER BY fk.name FOR JSON PATH) AS [fks]',
      '    FROM sys.tables t',
      '    WHERE t.is_ms_shipped = 0 AND t.temporal_type <> 1',
      '      AND NOT EXISTS (SELECT 1 FROM sys.extended_properties ep WHERE ep.class = 1 AND ep.major_id = t.object_id',
      "        AND ep.minor_id = 0 AND ep.name = N'microsoft_database_tools_support')",
      '    ORDER BY SCHEMA_NAME(t.schema_id), t.name FOR JSON PATH) AS [tables],',
      '  (SELECT SCHEMA_NAME(o.schema_id) AS [schema], o.name AS [name], RTRIM(o.type) AS [type],',
      '      OBJECT_SCHEMA_NAME(o.parent_object_id) AS [parentSchema], OBJECT_NAME(o.parent_object_id) AS [parent],',
      '      m.definition AS [def], m.uses_ansi_nulls AS [ansiNulls], m.uses_quoted_identifier AS [quotedId]',
      '    FROM sys.sql_modules m',
      '    JOIN sys.objects o ON o.object_id = m.object_id',
      "    WHERE o.is_ms_shipped = 0 AND o.type IN ('V', 'P', 'FN', 'IF', 'TF', 'TR')",
      '      AND NOT EXISTS (SELECT 1 FROM sys.extended_properties ep WHERE ep.class = 1 AND ep.major_id = o.object_id',
      "        AND ep.minor_id = 0 AND ep.name = N'microsoft_database_tools_support')",
      '    ORDER BY SCHEMA_NAME(o.schema_id), o.name FOR JSON PATH) AS [modules]',
      'FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);',
      "-- '?>' only occurs inside JSON strings, where '\\u003e' is an equivalent escape.",
      "SELECT REPLACE(@json, N'?>', N'?\\u003e') AS [processing-instruction(dbcompare)] FOR XML PATH(''), TYPE;"
    ]
  ).join('\n');

  var DBCMP_MODULE_TYPES = {
    FN: { label: 'Function', drop: 'FUNCTION', rank: 0 },
    IF: { label: 'Function', drop: 'FUNCTION', rank: 0 },
    TF: { label: 'Function', drop: 'FUNCTION', rank: 0 },
    V: { label: 'View', drop: 'VIEW', rank: 1 },
    P: { label: 'Procedure', drop: 'PROCEDURE', rank: 2 },
    TR: { label: 'Trigger', drop: 'TRIGGER', rank: 3 }
  };

  function dbcmpMap() { return Object.create(null); }
  function dbcmpLower(s) { return String(s).toLowerCase(); }
  function dbcmpQn(s) { return '[' + String(s).replace(/\]/g, ']]') + ']'; }
  function dbcmpFull(schema, name) { return dbcmpQn(schema) + '.' + dbcmpQn(name); }
  function dbcmpKey(schema, name) { return dbcmpLower(schema + '.' + name); }
  function dbcmpExpr(s) { return String(s || '').replace(/\s+/g, ''); }
  function dbcmpNum(v, fallback) { var s = String(v); return /^-?\d+(\.\d+)?$/.test(s) ? s : fallback; }
  // Text that ends up inside a /* */ header comment.
  function dbcmpSafeComment(s) { return String(s || '').replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' '); }

  // ---------- T-SQL script reader (SSMS "Generate Scripts" output) ----------
  // Builds the same object shape the extract query returns, so both inputs
  // share one compare engine. Only DDL is interpreted; nothing is executed.
  var DBCMP_BUILTIN_TYPES = dbcmpMap();
  ('bigint binary bit char date datetime datetime2 datetimeoffset decimal float geography geometry hierarchyid image int money ' +
    'nchar ntext numeric nvarchar real smalldatetime smallint smallmoney sql_variant sysname text time timestamp rowversion ' +
    'tinyint uniqueidentifier varbinary varchar xml').split(' ').forEach(function (t) { DBCMP_BUILTIN_TYPES[t] = true; });

  // Tokens: k = 'w' word, 'q' quoted identifier, 's' string, 'n' number, 'p' punctuation.
  // s/e are offsets into the source text so expressions can be sliced back out verbatim.
  // Starts above U+00A0 so a no-break space after a keyword still ends the word.
  var DBCMP_RE_WORD = /[A-Za-z_@#$ª-￿][\w@#$ª-￿]*/y;
  var DBCMP_RE_SPACE = /[\s​﻿]/;
  var DBCMP_RE_NUM = /(?:0x[0-9a-f]*|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/iy;
  function dbcmpTokenize(text, from, to, limit) {
    var out = [];
    var i = from || 0;
    var end = to == null ? text.length : to;
    while (i < end && (!limit || out.length < limit)) {
      var ch = text.charAt(i);
      var next = text.charAt(i + 1);
      if (ch <= ' ' || (ch > '~' && DBCMP_RE_SPACE.test(ch))) { i++; continue; }
      if (ch === '-' && next === '-') {
        var nl = text.indexOf('\n', i);
        i = nl < 0 ? end : nl + 1;
        continue;
      }
      if (ch === '/' && next === '*') {
        // T-SQL block comments nest.
        var depth = 1;
        i += 2;
        while (i < end && depth) {
          if (text.charAt(i) === '/' && text.charAt(i + 1) === '*') { depth++; i += 2; }
          else if (text.charAt(i) === '*' && text.charAt(i + 1) === '/') { depth--; i += 2; }
          else i++;
        }
        continue;
      }
      var start = i;
      if (ch === '[' || ch === '"') {
        var close = ch === '[' ? ']' : '"';
        var j = i + 1;
        var v = '';
        while (j < end) {
          var c = text.charAt(j);
          if (c === close) {
            if (text.charAt(j + 1) === close) { v += close; j += 2; continue; }
            break;
          }
          v += c;
          j++;
        }
        i = j + 1;
        out.push({ k: 'q', v: v, u: v.toUpperCase(), s: start, e: i });
        continue;
      }
      if (ch === "'" || ((ch === 'N' || ch === 'n') && next === "'")) {
        var q = ch === "'" ? i + 1 : i + 2;
        while (q < end) {
          if (text.charAt(q) === "'") {
            if (text.charAt(q + 1) === "'") { q += 2; continue; }
            break;
          }
          q++;
        }
        i = q + 1;
        out.push({ k: 's', v: text.slice(start, i), s: start, e: i });
        continue;
      }
      var m;
      DBCMP_RE_NUM.lastIndex = i;
      if (/[0-9.]/.test(ch) && (m = DBCMP_RE_NUM.exec(text))) {
        i += m[0].length;
        out.push({ k: 'n', v: m[0], s: start, e: i });
        continue;
      }
      DBCMP_RE_WORD.lastIndex = i;
      if ((m = DBCMP_RE_WORD.exec(text))) {
        i += m[0].length;
        out.push({ k: 'w', v: m[0], u: m[0].toUpperCase(), s: start, e: i });
        continue;
      }
      i++;
      out.push({ k: 'p', v: ch, s: start, e: i });
    }
    return out;
  }

  function DbcmpCursor(text, toks, from, to) {
    this.text = text;
    this.t = toks;
    this.i = from || 0;
    this.end = to == null ? toks.length : to;
  }
  DbcmpCursor.prototype = {
    peek: function (n) { var j = this.i + (n || 0); return j < this.end ? this.t[j] : null; },
    done: function () { return this.i >= this.end; },
    isW: function (word, n) { var t = this.peek(n); return !!t && t.k === 'w' && t.u === word; },
    isP: function (ch, n) { var t = this.peek(n); return !!t && t.k === 'p' && t.v === ch; },
    acceptW: function (word) { if (this.isW(word)) { this.i++; return true; } return false; },
    acceptP: function (ch) { if (this.isP(ch)) { this.i++; return true; } return false; },
    isIdent: function (n) { var t = this.peek(n); return !!t && (t.k === 'q' || t.k === 'w'); },
    ident: function () { var t = this.peek(); if (!t || (t.k !== 'q' && t.k !== 'w')) return null; this.i++; return t.v; },
    // Multi-part name: [schema].[name] -> ['schema', 'name'].
    name: function () {
      var parts = [];
      var p = this.ident();
      if (p === null) return null;
      parts.push(p);
      while (this.isP('.') && this.isIdent(1)) { this.i++; parts.push(this.ident()); }
      return parts;
    },
    // Index of the matching ')' for the '(' at the cursor, or -1.
    closeParen: function () {
      if (!this.isP('(')) return -1;
      var depth = 0;
      for (var j = this.i; j < this.end; j++) {
        var t = this.t[j];
        if (t.k !== 'p') continue;
        if (t.v === '(') depth++;
        else if (t.v === ')' && --depth === 0) return j;
      }
      return -1;
    },
    // Consumes a (...) group and returns its source text including the parentheses.
    group: function () {
      var c = this.closeParen();
      if (c < 0) return null;
      var s = this.text.slice(this.t[this.i].s, this.t[c].e);
      this.i = c + 1;
      return s;
    },
    // Token ranges of a (...) group split on top-level commas.
    groupItems: function () {
      var c = this.closeParen();
      if (c < 0) return null;
      var items = [];
      var depth = 0;
      var a = this.i + 1;
      for (var j = this.i + 1; j < c; j++) {
        var t = this.t[j];
        if (t.k !== 'p') continue;
        if (t.v === '(') depth++;
        else if (t.v === ')') depth--;
        else if (t.v === ',' && depth === 0) { items.push([a, j]); a = j + 1; }
      }
      if (a < c) items.push([a, c]);
      this.i = c + 1;
      return items;
    },
    sub: function (range) { return new DbcmpCursor(this.text, this.t, range[0], range[1]); },
    signedNum: function () {
      var neg = this.acceptP('-');
      var t = this.peek();
      if (!t || t.k !== 'n') return null;
      this.i++;
      return (neg ? '-' : '') + t.v;
    }
  };

  // Names SQL Server generates itself, e.g. DF__Orders__Amount__1A2B3C4D.
  function dbcmpSysName(n) { return /^(PK|UQ|DF|CK|FK)__.+__[0-9A-F]{8,16}$/i.test(n); }

  function dbcmpScriptType(parts, args) {
    var t = parts[parts.length - 1];
    var lt = dbcmpLower(t);
    var isUdt = (parts.length > 1 && dbcmpLower(parts[0]) !== 'sys') || !DBCMP_BUILTIN_TYPES[lt];
    var c = { type: isUdt ? t : lt, typeSchema: isUdt ? (parts.length > 1 ? parts[0] : 'dbo') : 'sys', udt: isUdt, len: 0, prec: 0, scale: 0 };
    if (isUdt) return c;
    var a0 = args[0];
    if (/^(n?varchar|n?char|varbinary|binary)$/.test(lt)) {
      var n = a0 === undefined ? 1 : dbcmpLower(a0) === 'max' ? -1 : Number(a0);
      c.len = n === -1 ? -1 : n * (lt.charAt(0) === 'n' ? 2 : 1);
    } else if (lt === 'decimal' || lt === 'numeric') {
      c.prec = a0 === undefined ? 18 : Number(a0);
      c.scale = args[1] === undefined ? 0 : Number(args[1]);
    } else if (lt === 'datetime2' || lt === 'time' || lt === 'datetimeoffset') {
      c.scale = a0 === undefined ? 7 : Number(a0);
    }
    return c;
  }

  // Column list of an index/key: ([a] ASC, [b] DESC).
  function dbcmpScriptKeyCols(cur, inc) {
    var items = cur.groupItems();
    if (!items) return [];
    return items.map(function (r) {
      var sc = cur.sub(r);
      var name = sc.ident();
      var desc = sc.acceptW('DESC');
      return name === null ? null : { name: name, desc: desc, inc: inc };
    }).filter(Boolean);
  }

  function dbcmpScriptFkAction(cur, fk) {
    while (cur.acceptW('ON')) {
      var which = cur.acceptW('DELETE') ? 'onDelete' : cur.acceptW('UPDATE') ? 'onUpdate' : null;
      var act = 'NO_ACTION';
      if (cur.acceptW('CASCADE')) act = 'CASCADE';
      else if (cur.acceptW('SET')) act = cur.acceptW('NULL') ? 'SET_NULL' : (cur.acceptW('DEFAULT'), 'SET_DEFAULT');
      else if (cur.acceptW('NO')) cur.acceptW('ACTION');
      if (which) fk[which] = act;
    }
  }

  // Table-level constraint, from CREATE TABLE/TYPE bodies and ALTER TABLE ... ADD.
  // Returns false when the tokens are not a constraint.
  function dbcmpScriptConstraint(cur, tbl, name) {
    var sys = !name || dbcmpSysName(name);
    if (cur.isW('PRIMARY') || cur.isW('UNIQUE')) {
      var pk = cur.acceptW('PRIMARY');
      if (pk) cur.acceptW('KEY'); else cur.acceptW('UNIQUE');
      var kind = cur.acceptW('CLUSTERED') ? 'CLUSTERED' : cur.acceptW('NONCLUSTERED') ? 'NONCLUSTERED' : (pk ? 'CLUSTERED' : 'NONCLUSTERED');
      // SSMS leaves system-generated names out; '' makes the drop look the name up on the target.
      tbl.indexes.push({ name: name || '', kind: kind, unique: true, pk: pk, uq: !pk, sys: sys, cols: dbcmpScriptKeyCols(cur, false) });
      return true;
    }
    if (cur.acceptW('INDEX')) {
      var ixName = cur.ident();
      var unique = cur.acceptW('UNIQUE');
      var ixKind = cur.acceptW('CLUSTERED') ? 'CLUSTERED' : (cur.acceptW('NONCLUSTERED'), 'NONCLUSTERED');
      tbl.indexes.push({ name: ixName, kind: ixKind, unique: unique, pk: false, uq: false, sys: false, cols: dbcmpScriptKeyCols(cur, false) });
      return true;
    }
    if (cur.acceptW('CHECK')) {
      if (cur.acceptW('NOT')) { cur.acceptW('FOR'); cur.acceptW('REPLICATION'); }
      var g = cur.group();
      // SSMS writes CHECK ((expr)); the stored definition is the inner (expr).
      if (g) tbl.checks.push({ name: name || '', def: g.slice(1, -1).trim(), sys: sys });
      return true;
    }
    if (cur.acceptW('FOREIGN')) {
      cur.acceptW('KEY');
      var cols = dbcmpScriptKeyCols(cur, false);
      if (!cur.acceptW('REFERENCES')) return true;
      var ref = cur.name() || [];
      var refCols = cur.isP('(') ? dbcmpScriptKeyCols(cur, false) : [];
      var fk = { name: name || '', sys: sys, refSchema: ref.length > 1 ? ref[ref.length - 2] : 'dbo', refTable: ref[ref.length - 1],
        onDelete: 'NO_ACTION', onUpdate: 'NO_ACTION',
        cols: cols.map(function (c, k) { return { col: c.name, ref: refCols[k] ? refCols[k].name : c.name }; }) };
      dbcmpScriptFkAction(cur, fk);
      if (tbl.fks) tbl.fks.push(fk);
      return true;
    }
    if (cur.acceptW('DEFAULT')) {
      var def = cur.group();
      if (cur.acceptW('FOR')) {
        var colName = cur.ident();
        var col = tbl.columns.filter(function (c) { return dbcmpLower(c.name) === dbcmpLower(colName); })[0];
        if (col && def) { col.dfDef = def; col.dfName = name || ''; col.dfSys = sys; }
      }
      return true;
    }
    return false;
  }

  function dbcmpScriptColumn(cur, tbl) {
    var name = cur.ident();
    if (name === null) return;
    var col = { id: tbl.columns.length + 1, name: name, nullable: true, identity: false };
    if (cur.acceptW('AS')) {
      $.extend(col, { type: 'computed', typeSchema: 'sys', udt: false, len: 0, prec: 0, scale: 0 });
      col.computed = cur.isP('(') ? cur.group() : '';
    } else {
      var parts = cur.name() || ['sql_variant'];
      var args = [];
      if (cur.isP('(')) {
        cur.groupItems().forEach(function (r) { var t = cur.t[r[0]]; if (t) args.push(t.v); });
      }
      $.extend(col, dbcmpScriptType(parts, args));
    }
    var pending = null;
    while (!cur.done()) {
      if (cur.acceptW('PERSISTED')) col.persisted = true;
      else if (cur.acceptW('COLLATE')) col.collation = cur.ident();
      else if (cur.acceptW('IDENTITY')) {
        col.identity = true;
        col.seed = '1';
        col.incr = '1';
        if (cur.acceptP('(')) {
          col.seed = cur.signedNum() || '1';
          if (cur.acceptP(',')) col.incr = cur.signedNum() || '1';
          cur.acceptP(')');
        }
      } else if (cur.isW('NOT') && cur.isW('NULL', 1)) { cur.i += 2; col.nullable = false; }
      else if (cur.acceptW('NULL')) col.nullable = true;
      else if (cur.acceptW('CONSTRAINT')) pending = cur.ident();
      else if (cur.acceptW('DEFAULT')) {
        col.dfDef = cur.group();
        col.dfName = pending || '';
        col.dfSys = !pending || dbcmpSysName(pending);
        pending = null;
      } else if (cur.isW('PRIMARY') || cur.isW('UNIQUE') || cur.isW('CHECK')) {
        var before = { ix: tbl.indexes.length, ck: tbl.checks.length };
        dbcmpScriptConstraint(cur, tbl, pending);
        // Column-level keys list no columns of their own.
        if (tbl.indexes.length > before.ix && !tbl.indexes[before.ix].cols.length) tbl.indexes[before.ix].cols = [{ name: name, desc: false, inc: false }];
        if (tbl.checks.length > before.ck) tbl.checks[before.ck].col = name;
        pending = null;
      } else if (cur.acceptW('REFERENCES')) {
        var ref = cur.name() || [];
        var refCols = cur.isP('(') ? dbcmpScriptKeyCols(cur, false) : [];
        var fk = { name: pending || '', sys: !pending || dbcmpSysName(pending), refSchema: ref.length > 1 ? ref[ref.length - 2] : 'dbo',
          refTable: ref[ref.length - 1], onDelete: 'NO_ACTION', onUpdate: 'NO_ACTION', cols: [{ col: name, ref: refCols[0] ? refCols[0].name : name }] };
        dbcmpScriptFkAction(cur, fk);
        if (tbl.fks) tbl.fks.push(fk);
        pending = null;
      } else if (cur.isP('(')) cur.group();
      else cur.i++;
    }
    tbl.columns.push(col);
  }

  // CREATE TABLE / CREATE TYPE ... AS TABLE body.
  function dbcmpScriptTableBody(cur, tbl) {
    var items = cur.groupItems() || [];
    items.forEach(function (r) {
      var sc = cur.sub(r);
      var name = null;
      if (sc.acceptW('CONSTRAINT')) name = sc.ident();
      if (!dbcmpScriptConstraint(sc, tbl, name) && name === null) {
        sc.i = r[0];
        dbcmpScriptColumn(sc, tbl);
      }
    });
  }

  function dbcmpScriptModuleType(cur, kind) {
    if (kind === 'VIEW') return 'V';
    if (kind === 'PROC' || kind === 'PROCEDURE') return 'P';
    if (kind === 'TRIGGER') return 'TR';
    while (!cur.done() && !cur.isW('RETURNS')) cur.i++;
    if (!cur.acceptW('RETURNS')) return 'FN';
    if (cur.isW('TABLE')) return 'IF';
    var t = cur.peek();
    return t && t.k === 'w' && t.v.charAt(0) === '@' && cur.isW('TABLE', 1) ? 'TF' : 'FN';
  }

  // GO lines that end a batch, as SSMS sees them: a GO line inside a block
  // comment, string literal or quoted name is part of the batch. Returns
  // [{ index, end }]; end excludes the line break after GO.
  function dbcmpGoLines(text) {
    var goRe = /[ \t]*GO[ \t]*(?:--[^\n]*)?\r?(?=\n|$)/iy;
    var out = [];
    var n = text.length;
    var depth = 0; // block comments nest in T-SQL
    var quote = ''; // closing char of the open string or quoted name
    var i = 0;
    while (i < n) {
      if (!depth && !quote && (i === 0 || text.charAt(i - 1) === '\n')) {
        goRe.lastIndex = i;
        var m = goRe.exec(text);
        if (m) {
          out.push({ index: i, end: i + m[0].length });
          i += m[0].length;
          continue;
        }
      }
      var c = text.charAt(i);
      var d = text.charAt(i + 1);
      if (depth) {
        if (c === '/' && d === '*') { depth++; i += 2; } else if (c === '*' && d === '/') { depth--; i += 2; } else i++;
      } else if (quote) {
        if (c === quote) {
          if (d === quote) i += 2;
          else { quote = ''; i++; }
        } else i++;
      } else if (c === '-' && d === '-') {
        var nl = text.indexOf('\n', i);
        i = nl < 0 ? n : nl;
      } else if (c === '/' && d === '*') {
        depth = 1;
        i += 2;
      } else {
        if (c === "'") quote = "'";
        else if (c === '"') quote = '"';
        else if (c === '[') quote = ']';
        i++;
      }
    }
    return out;
  }

  function dbcmpParseScript(text, fallbackName) {
    var raw = { db: fallbackName || 'Script', at: '', schemas: [], sequences: [], tableTypes: [], tables: [], modules: [], scripts: [] };
    var tables = dbcmpMap();
    var ansiNulls = true;
    var quotedId = true;
    // sqlcmd-style batch split: a line holding only GO.
    var batches = []; // { text, start, end }: start/end span the batch, its GO line and line break
    var pos = 0;
    var from = 0;
    dbcmpGoLines(text).forEach(function (g) {
      batches.push({ text: text.slice(pos, g.index), start: from, end: text.charAt(g.end) === '\n' ? g.end + 1 : g.end });
      pos = g.end;
      from = batches[batches.length - 1].end;
    });
    batches.push({ text: text.slice(pos), start: from, end: text.length });
    // SSMS writes the object header comment and SET batches before each object;
    // they are kept with the object so its script matches the file exactly.
    var leadStart = -1;
    batches.forEach(function (bt) {
      var batch = bt.text;
      var head = dbcmpTokenize(batch, 0, batch.length, 12);
      if (!head.length) return;
      var cur = new DbcmpCursor(batch, head);
      var scriptStart = leadStart < 0 ? bt.start : leadStart;
      if (!cur.isW('SET')) leadStart = -1;
      if (cur.isW('USE')) {
        cur.i++;
        var db = cur.ident();
        if (db && !fallbackName) raw.db = db;
        return;
      }
      if (cur.isW('SET')) {
        if (leadStart < 0) leadStart = bt.start;
        var setRe = /\bSET\s+(ANSI_NULLS|QUOTED_IDENTIFIER)\s+(ON|OFF)\b/gi;
        var sm;
        while ((sm = setRe.exec(batch))) {
          if (sm[1].toUpperCase() === 'ANSI_NULLS') ansiNulls = sm[2].toUpperCase() === 'ON';
          else quotedId = sm[2].toUpperCase() === 'ON';
        }
        return;
      }
      if (!cur.isW('CREATE') && !cur.isW('ALTER')) return;
      // Only the leading tokens were read so far; statements that need the whole body re-tokenize.
      var isAlter = cur.isW('ALTER');
      cur.i++;
      var orAlter = !isAlter && cur.isW('OR') && cur.isW('ALTER', 1);
      if (orAlter) cur.i += 2;
      var kind = cur.peek() && cur.peek().u;
      // Text of every view/procedure/function/trigger/type, in file order, for card 4.
      if (!isAlter && (kind === 'VIEW' || kind === 'PROC' || kind === 'PROCEDURE' || kind === 'FUNCTION' || kind === 'TRIGGER' || kind === 'TYPE')) {
        raw.scripts.push(text.slice(scriptStart, bt.end));
      }

      if (!isAlter && !orAlter && kind === 'SCHEMA') {
        cur.i++;
        var sn = cur.ident();
        if (sn) raw.schemas.push({ name: sn });
        return;
      }
      if (kind === 'VIEW' || kind === 'PROC' || kind === 'PROCEDURE' || kind === 'FUNCTION' || kind === 'TRIGGER') {
        if (isAlter) return;
        var full = dbcmpTokenize(batch, 0, batch.length, 4000);
        var mc = new DbcmpCursor(batch, full, cur.i + 1);
        var mn = mc.name();
        if (!mn) return;
        if (kind === 'TRIGGER') {
          mc.acceptW('ON');
          if (mc.isW('DATABASE') || mc.isW('ALL')) return;
        }
        raw.modules.push({ schema: mn.length > 1 ? mn[mn.length - 2] : 'dbo', name: mn[mn.length - 1], type: dbcmpScriptModuleType(mc, kind),
          // Kept byte for byte: only the line break that belongs to the GO line
          // before it and the one SSMS puts in front of the GO after it are removed.
          def: batch.replace(/^\r?\n/, '').replace(/\r?\n$/, ''), ansiNulls: ansiNulls, quotedId: quotedId,
          script: text.slice(scriptStart, bt.end) });
        return;
      }

      var toks = dbcmpTokenize(batch, 0, batch.length);
      var c = new DbcmpCursor(batch, toks, cur.i);
      if (!isAlter && kind === 'TABLE') {
        c.i++;
        var tn = c.name();
        if (!tn || tn[tn.length - 1].charAt(0) === '#') return;
        var tbl = { schema: tn.length > 1 ? tn[tn.length - 2] : 'dbo', name: tn[tn.length - 1], columns: [], indexes: [], checks: [], fks: [] };
        dbcmpScriptTableBody(c, tbl);
        tables[dbcmpKey(tbl.schema, tbl.name)] = tbl;
        raw.tables.push(tbl);
      } else if (!isAlter && kind === 'TYPE') {
        c.i++;
        var ttn = c.name();
        if (!ttn || !c.acceptW('AS') || !c.acceptW('TABLE')) return;
        var tt = { schema: ttn.length > 1 ? ttn[ttn.length - 2] : 'dbo', name: ttn[ttn.length - 1], columns: [], indexes: [], checks: [], usedBy: [],
          script: text.slice(scriptStart, bt.end) };
        dbcmpScriptTableBody(c, tt);
        raw.tableTypes.push(tt);
      } else if (!isAlter && kind === 'SEQUENCE') {
        c.i++;
        var qn = c.name();
        if (!qn) return;
        var sq = { schema: qn.length > 1 ? qn[qn.length - 2] : 'dbo', name: qn[qn.length - 1], type: 'bigint', typeSchema: 'sys', udt: false,
          prec: 0, scale: 0, start: '', incr: '1', min: '', max: '', cycle: false, cached: true };
        while (!c.done()) {
          if (c.acceptW('AS')) {
            var stp = c.name() || ['bigint'];
            var sargs = [];
            if (c.isP('(')) c.groupItems().forEach(function (r) { sargs.push(c.t[r[0]].v); });
            $.extend(sq, dbcmpScriptType(stp, sargs));
          } else if (c.acceptW('START')) { c.acceptW('WITH'); sq.start = c.signedNum() || ''; }
          else if (c.acceptW('INCREMENT')) { c.acceptW('BY'); sq.incr = c.signedNum() || '1'; }
          else if (c.acceptW('MINVALUE')) sq.min = c.signedNum() || '';
          else if (c.acceptW('MAXVALUE')) sq.max = c.signedNum() || '';
          else if (c.acceptW('CYCLE')) sq.cycle = true;
          else if (c.acceptW('CACHE')) { sq.cached = true; var cs = c.signedNum(); if (cs) sq.cacheSize = Number(cs); }
          else if (c.acceptW('NO')) {
            if (c.acceptW('CACHE')) sq.cached = false;
            else if (c.acceptW('CYCLE')) sq.cycle = false;
            else c.i++;
          } else c.i++;
        }
        raw.sequences.push(sq);
      } else if (!isAlter) {
        // CREATE [UNIQUE] [CLUSTERED|NONCLUSTERED] INDEX name ON table (...)
        var uniq = c.acceptW('UNIQUE');
        var ixKind = c.acceptW('CLUSTERED') ? 'CLUSTERED' : (c.acceptW('NONCLUSTERED'), 'NONCLUSTERED');
        if (!c.acceptW('INDEX')) return;
        var ixName = c.ident();
        if (!c.acceptW('ON')) return;
        var on = c.name();
        var owner = on && tables[dbcmpKey(on.length > 1 ? on[on.length - 2] : 'dbo', on[on.length - 1])];
        if (!owner || ixName === null) return;
        var ix = { name: ixName, kind: ixKind, unique: uniq, pk: false, uq: false, sys: false, cols: dbcmpScriptKeyCols(c, false) };
        if (c.acceptW('INCLUDE')) ix.cols = ix.cols.concat(dbcmpScriptKeyCols(c, true));
        if (c.acceptW('WHERE')) {
          var ws = c.peek();
          var we = null;
          while (!c.done() && !(c.isW('WITH') && c.isP('(', 1)) && !c.isW('ON')) {
            var close = c.isP('(') ? c.closeParen() : -1;
            c.i = close > 0 ? close + 1 : c.i + 1;
            we = c.t[c.i - 1];
          }
          if (ws && we) ix.filter = batch.slice(ws.s, we.e).trim();
        }
        owner.indexes.push(ix);
      } else if (kind === 'TABLE') {
        // ALTER TABLE name [WITH CHECK|NOCHECK] ADD ...
        c.i++;
        var an = c.name();
        var target = an && tables[dbcmpKey(an.length > 1 ? an[an.length - 2] : 'dbo', an[an.length - 1])];
        if (!target) return;
        if (c.acceptW('WITH')) { c.acceptW('CHECK'); c.acceptW('NOCHECK'); }
        if (!c.acceptW('ADD')) return;
        var cn = null;
        if (c.acceptW('CONSTRAINT')) cn = c.ident();
        var mark = c.i;
        if (!dbcmpScriptConstraint(c, target, cn) && cn === null) {
          c.i = mark;
          dbcmpScriptColumn(c, target);
        }
      }
    });
    // A script has no dependency catalog, so table type users are found by name.
    // Each definition is split into words once instead of one regex scan per table type.
    var wordRe = /[\w@#$ª-￿]+/g;
    var byWord = dbcmpMap();
    var odd = [];
    raw.tableTypes.forEach(function (tt) {
      if (/^[\w@#$ª-￿]+$/.test(tt.name)) (byWord[dbcmpLower(tt.name)] = byWord[dbcmpLower(tt.name)] || []).push(tt);
      else odd.push({ tt: tt, re: new RegExp('(^|[^\\w@#$])' + tt.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\w@#$])', 'i') });
    });
    if (raw.tableTypes.length) raw.modules.forEach(function (m) {
      var users = dbcmpMap();
      var w;
      wordRe.lastIndex = 0;
      while ((w = wordRe.exec(m.def))) {
        var list = byWord[dbcmpLower(w[0])];
        if (list) list.forEach(function (tt) { users[dbcmpKey(tt.schema, tt.name)] = tt; });
      }
      odd.forEach(function (o) { if (o.re.test(m.def)) users[dbcmpKey(o.tt.schema, o.tt.name)] = o.tt; });
      Object.keys(users).forEach(function (k) { users[k].usedBy.push({ schema: m.schema, name: m.name }); });
    });
    return raw;
  }

  // Script files from SSMS are usually UTF-16 LE; everything else is read as UTF-8.
  function dbcmpDecode(buf) {
    var b = new Uint8Array(buf);
    var enc = 'utf-8';
    if (b[0] === 0xFF && b[1] === 0xFE) enc = 'utf-16le';
    else if (b[0] === 0xFE && b[1] === 0xFF) enc = 'utf-16be';
    else if (b.length > 3 && b[0] !== 0 && b[1] === 0 && b[3] === 0) enc = 'utf-16le';
    return new TextDecoder(enc).decode(b);
  }

  // Accepts the extract query result (raw JSON, the SSMS "<?dbcompare ...?>"
  // XML cell or a saved file) or a DDL script from SSMS "Generate Scripts".
  function dbcmpParse(text, fallbackName) {
    var raw;
    var fromScript = false;
    if (/^\s*(\{|<\?dbcompare\b)/.test(text)) {
      var start = text.indexOf('{');
      var end = text.lastIndexOf('}');
      if (start < 0 || end < start) throw new Error('ไม่พบข้อมูลจาก Query');
      try { raw = JSON.parse(text.slice(start, end + 1)); } catch (e) { throw new Error('ข้อมูลไม่ครบหรือถูกตัด (JSON ไม่ถูกต้อง)'); }
    } else if (/\bCREATE\s+(OR\s+ALTER\s+)?(TABLE|VIEW|PROC|PROCEDURE|FUNCTION|TRIGGER|TYPE|SEQUENCE)\b/i.test(text)) {
      raw = dbcmpParseScript(text, fallbackName);
      fromScript = true;
    } else {
      throw new Error('ไม่พบข้อมูล schema (ต้องเป็นผลลัพธ์จาก Query หรือ script จาก Generate Scripts)');
    }
    if (!raw || typeof raw !== 'object' || typeof raw.db !== 'string') throw new Error('ไม่ใช่ผลลัพธ์จาก Query ของเครื่องมือนี้');
    function arr(v) { return Array.isArray(v) ? v.filter(function (x) { return x && typeof x === 'object'; }) : []; }
    function named(x) { return typeof x.name === 'string' && x.name !== ''; }
    var db = {
      name: raw.db,
      at: typeof raw.at === 'string' ? raw.at : '',
      version: typeof raw.version === 'string' ? raw.version : '',
      schemas: dbcmpMap(),
      tables: dbcmpMap(),
      tableTypes: dbcmpMap(),
      sequences: dbcmpMap(),
      modules: dbcmpMap(),
      tableCount: 0,
      tableTypeCount: 0,
      sequenceCount: 0,
      moduleCount: 0,
      encrypted: [],
      // Object scripts as written in a Generate Scripts file; a query extract has none.
      scripts: fromScript ? raw.scripts : []
    };
    function tableShape(t) {
      t.columns = arr(t.columns).filter(function (c) { return named(c) && typeof c.type === 'string'; });
      t.indexes = arr(t.indexes).filter(named);
      t.indexes.forEach(function (ix) { ix.cols = arr(ix.cols).filter(named); });
      t.checks = arr(t.checks).filter(function (ck) { return named(ck) && typeof ck.def === 'string'; });
    }
    arr(raw.schemas).filter(named).forEach(function (s) { db.schemas[dbcmpLower(s.name)] = s.name; });
    arr(raw.sequences).forEach(function (sq) {
      if (!named(sq) || typeof sq.schema !== 'string' || typeof sq.type !== 'string') return;
      db.sequences[dbcmpKey(sq.schema, sq.name)] = sq;
      db.sequenceCount++;
    });
    arr(raw.tableTypes).forEach(function (tt) {
      if (!named(tt) || typeof tt.schema !== 'string') return;
      tableShape(tt);
      tt.fks = [];
      tt.usedBy = arr(tt.usedBy).filter(function (u) { return named(u) && typeof u.schema === 'string'; });
      db.tableTypes[dbcmpKey(tt.schema, tt.name)] = tt;
      db.tableTypeCount++;
    });
    arr(raw.tables).forEach(function (t) {
      if (!named(t) || typeof t.schema !== 'string') return;
      tableShape(t);
      t.fks = arr(t.fks).filter(function (fk) { return named(fk) && typeof fk.refSchema === 'string' && typeof fk.refTable === 'string'; });
      t.fks.forEach(function (fk) { fk.cols = arr(fk.cols).filter(function (c) { return typeof c.col === 'string' && typeof c.ref === 'string'; }); });
      db.tables[dbcmpKey(t.schema, t.name)] = t;
      db.tableCount++;
    });
    arr(raw.modules).forEach(function (m) {
      if (!named(m) || typeof m.schema !== 'string' || !DBCMP_MODULE_TYPES[m.type]) return;
      if (typeof m.def !== 'string') { db.encrypted.push(m.schema + '.' + m.name); return; }
      db.modules[dbcmpKey(m.schema, m.name)] = m;
      db.moduleCount++;
    });
    return db;
  }

  function dbcmpColType(c) {
    if (c.udt) return dbcmpFull(c.typeSchema || 'dbo', c.type);
    var t = dbcmpLower(c.type);
    if (!/^[a-z0-9_]+$/.test(t)) return dbcmpQn(c.type);
    var len = Number(c.len);
    if (/^(n?varchar|n?char|varbinary|binary)$/.test(t)) {
      if (len === -1) return t + '(max)';
      return t + '(' + (t.charAt(0) === 'n' ? len / 2 : len) + ')';
    }
    if (t === 'decimal' || t === 'numeric') return t + '(' + Number(c.prec) + ', ' + Number(c.scale) + ')';
    if (t === 'datetime2' || t === 'time' || t === 'datetimeoffset') return t + '(' + Number(c.scale) + ')';
    return t;
  }
  function dbcmpIdentity(c) { return c.identity ? dbcmpNum(c.seed, '1') + ', ' + dbcmpNum(c.incr, '1') : ''; }
  // mode: 'create' (identity + inline default), 'alter' (type/null only), 'desc' (for display).
  function dbcmpColDef(c, opts, mode) {
    if (c.computed) return dbcmpQn(c.name) + ' AS ' + c.computed + (c.persisted ? ' PERSISTED' : '');
    var s = dbcmpQn(c.name) + ' ' + dbcmpColType(c);
    if (c.collation && !opts.ignoreCollation && /^\w+$/.test(c.collation)) s += ' COLLATE ' + c.collation;
    if (c.identity && mode !== 'alter') s += ' IDENTITY(' + dbcmpIdentity(c) + ')';
    s += c.nullable ? ' NULL' : ' NOT NULL';
    if (mode === 'create' && c.dfDef) s += (c.dfSys ? '' : ' CONSTRAINT ' + dbcmpQn(c.dfName)) + ' DEFAULT ' + c.dfDef;
    return s;
  }
  function dbcmpColDesc(c, opts) { return dbcmpColDef(c, opts, 'desc').slice(dbcmpQn(c.name).length + 1); }
  function dbcmpColSig(c, opts) {
    if (c.computed) return 'calc|' + dbcmpExpr(c.computed) + '|' + !!c.persisted;
    return [dbcmpColType(c).toLowerCase(), !!c.nullable, dbcmpIdentity(c), opts.ignoreCollation ? '' : (c.collation || '')].join('|');
  }

  // System-named constraints get a random name per database, so they match by shape.
  function dbcmpItemKey(item, sig) { return item.sys ? 'sig:' + sig : 'name:' + dbcmpLower(item.name); }

  function dbcmpIxCols(ix, inc) { return ix.cols.filter(function (c) { return !!c.inc === inc; }); }
  function dbcmpIxSig(ix) {
    return [ix.pk ? 'pk' : ix.uq ? 'uq' : 'ix', ix.kind, !!ix.unique,
      dbcmpIxCols(ix, false).map(function (c) { return dbcmpLower(c.name) + (c.desc ? ' desc' : ''); }).join(','),
      dbcmpIxCols(ix, true).map(function (c) { return dbcmpLower(c.name); }).sort().join(','),
      dbcmpExpr(ix.filter)].join('|');
  }
  function dbcmpIxKey(ix) { return ix.pk ? 'pk' : dbcmpItemKey(ix, dbcmpIxSig(ix)); }
  function dbcmpIxLabel(ix) { return (ix.pk ? 'Primary key' : ix.uq ? 'Unique' : 'Index') + (ix.name ? ' ' + ix.name : ''); }
  function dbcmpCkLabel(ck) { return 'Check' + (ck.name ? ' ' + ck.name : ''); }
  function dbcmpFkLabel(fk) { return 'FK' + (fk.name ? ' ' + fk.name : ''); }
  function dbcmpIxCreate(tbl, ix) {
    var keys = dbcmpIxCols(ix, false).map(function (c) { return dbcmpQn(c.name) + (c.desc ? ' DESC' : ' ASC'); }).join(', ');
    var type = ix.kind === 'CLUSTERED' ? 'CLUSTERED' : 'NONCLUSTERED';
    if (ix.pk || ix.uq) {
      return 'ALTER TABLE ' + tbl + ' ADD ' + (ix.sys ? '' : 'CONSTRAINT ' + dbcmpQn(ix.name) + ' ') +
        (ix.pk ? 'PRIMARY KEY ' : 'UNIQUE ') + type + ' (' + keys + ')';
    }
    var inc = dbcmpIxCols(ix, true).map(function (c) { return dbcmpQn(c.name); }).join(', ');
    return 'CREATE ' + (ix.unique ? 'UNIQUE ' : '') + type + ' INDEX ' + dbcmpQn(ix.name) + ' ON ' + tbl +
      ' (' + keys + ')' + (inc ? ' INCLUDE (' + inc + ')' : '') + (ix.filter ? ' WHERE ' + ix.filter : '');
  }
  function dbcmpIxDrop(tbl, ix) {
    return ix.pk || ix.uq ? 'ALTER TABLE ' + tbl + ' DROP CONSTRAINT ' + dbcmpQn(ix.name) : 'DROP INDEX ' + dbcmpQn(ix.name) + ' ON ' + tbl;
  }

  function dbcmpCkKey(ck) { return dbcmpItemKey(ck, dbcmpExpr(ck.def)); }
  function dbcmpCkCreate(tbl, ck) { return 'ALTER TABLE ' + tbl + ' ADD ' + (ck.sys ? '' : 'CONSTRAINT ' + dbcmpQn(ck.name) + ' ') + 'CHECK ' + ck.def; }

  function dbcmpFkSig(fk) {
    return [fk.cols.map(function (c) { return dbcmpLower(c.col); }).join(','), dbcmpKey(fk.refSchema, fk.refTable),
      fk.cols.map(function (c) { return dbcmpLower(c.ref); }).join(','), fk.onDelete || '', fk.onUpdate || ''].join('|');
  }
  function dbcmpFkKey(tableKey, fk) { return 'fk:' + tableKey + ':' + dbcmpItemKey(fk, dbcmpFkSig(fk)); }
  function dbcmpFkAction(v, verb) {
    v = String(v || '').toUpperCase();
    return /^(CASCADE|SET_NULL|SET_DEFAULT)$/.test(v) ? ' ON ' + verb + ' ' + v.replace('_', ' ') : '';
  }
  function dbcmpFkCreate(tbl, fk) {
    return 'ALTER TABLE ' + tbl + ' ADD ' + (fk.sys ? '' : 'CONSTRAINT ' + dbcmpQn(fk.name) + ' ') +
      'FOREIGN KEY (' + fk.cols.map(function (c) { return dbcmpQn(c.col); }).join(', ') + ') REFERENCES ' +
      dbcmpFull(fk.refSchema, fk.refTable) + ' (' + fk.cols.map(function (c) { return dbcmpQn(c.ref); }).join(', ') + ')' +
      dbcmpFkAction(fk.onDelete, 'DELETE') + dbcmpFkAction(fk.onUpdate, 'UPDATE');
  }
  function dbcmpDropConstraint(tbl, name) { return 'ALTER TABLE ' + tbl + ' DROP CONSTRAINT ' + dbcmpQn(name); }

  function dbcmpLit(v) { return "N'" + String(v).replace(/'/g, "''") + "'"; }
  function dbcmpObjId(tbl) { return 'OBJECT_ID(' + dbcmpLit(tbl) + ')'; }
  function dbcmpListLit(names) { return dbcmpLit(names.map(function (n) { return n + ','; }).join('')); }
  var DBCMP_XML_TEXT = " FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)')";
  // SSMS leaves system-generated constraint names out, so those are looked up on the target at run time.
  function dbcmpDropLookup(tbl, lookup) {
    return 'DECLARE @c sysname;\n' + lookup + ';\n' +
      "IF @c IS NOT NULL EXEC (N'ALTER TABLE " + tbl.replace(/'/g, "''") + " DROP CONSTRAINT ' + QUOTENAME(@c));";
  }
  function dbcmpDfDrop(tbl, col) {
    if (col.dfName) return dbcmpDropConstraint(tbl, col.dfName);
    return dbcmpDropLookup(tbl, 'SELECT @c = dc.name FROM sys.default_constraints dc' +
      ' JOIN sys.columns c ON c.object_id = dc.parent_object_id AND c.column_id = dc.parent_column_id' +
      ' WHERE dc.parent_object_id = ' + dbcmpObjId(tbl) + ' AND c.name = ' + dbcmpLit(col.name));
  }
  function dbcmpIxDropSql(tbl, ix) {
    if (ix.name || !(ix.pk || ix.uq)) return dbcmpIxDrop(tbl, ix);
    var q = 'SELECT @c = k.name FROM sys.key_constraints k WHERE k.parent_object_id = ' + dbcmpObjId(tbl) + " AND k.type = '" + (ix.pk ? 'PK' : 'UQ') + "'";
    if (ix.uq) {
      q += " AND (SELECT c.name + N',' FROM sys.index_columns ic JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id" +
        ' WHERE ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id AND ic.is_included_column = 0 ORDER BY ic.key_ordinal' +
        DBCMP_XML_TEXT + ' = ' + dbcmpListLit(dbcmpIxCols(ix, false).map(function (c) { return c.name; }));
    }
    return dbcmpDropLookup(tbl, q);
  }
  function dbcmpCkDrop(tbl, ck) {
    if (ck.name) return dbcmpDropConstraint(tbl, ck.name);
    return dbcmpDropLookup(tbl, 'SELECT @c = ck.name FROM sys.check_constraints ck WHERE ck.parent_object_id = ' + dbcmpObjId(tbl) +
      " AND REPLACE(REPLACE(REPLACE(REPLACE(ck.definition, N' ', N''), NCHAR(9), N''), NCHAR(13), N''), NCHAR(10), N'') = " + dbcmpLit(dbcmpExpr(ck.def)));
  }
  function dbcmpFkWhere(tbl, fk, byShape) {
    var w = 'fk.parent_object_id = ' + dbcmpObjId(tbl);
    if (fk.name && !byShape) return w + ' AND fk.name = ' + dbcmpLit(fk.name);
    return w + ' AND fk.referenced_object_id = ' + dbcmpObjId(dbcmpFull(fk.refSchema, fk.refTable)) +
      " AND (SELECT pc.name + N',' FROM sys.foreign_key_columns fkc" +
      ' JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id' +
      ' WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id' +
      DBCMP_XML_TEXT + ' = ' + dbcmpListLit(fk.cols.map(function (c) { return c.col; }));
  }
  // FK drops and adds are guarded: a key rebuilt on another table drops and puts back the same FK.
  function dbcmpFkDrop(tbl, fk) { return dbcmpDropLookup(tbl, 'SELECT @c = fk.name FROM sys.foreign_keys fk WHERE ' + dbcmpFkWhere(tbl, fk, false)); }
  function dbcmpFkAdd(tbl, fk) {
    return 'IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys fk WHERE ' + dbcmpFkWhere(tbl, fk, true) + ')\n    ' + dbcmpFkCreate(tbl, fk);
  }

  // Everything needed to turn table T (target) into table S (source).
  // entries: the changes the user can tick. steps: the SQL; a step is kept when
  // any of its deps is ticked and all of its req (new columns it uses) are.
  // Phases: 0 drop FKs, 1 drop defaults/checks/indexes, 3 columns, 4 add
  // indexes/checks/defaults, 5 add FKs (-1 and 6 are FKs of other tables, see dbcmpCrossFks).
  function dbcmpTablePlan(S, T, opts) {
    var tbl = dbcmpFull(S.schema, S.name);
    var label = S.schema + '.' + S.name;
    var tableKey = dbcmpKey(S.schema, S.name);
    var p = { details: [], warnings: [], entries: [], steps: [] };
    var sCols = dbcmpMap();
    var tCols = dbcmpMap();
    S.columns.forEach(function (c) { sCols[dbcmpLower(c.name)] = c; });
    T.columns.forEach(function (c) { tCols[dbcmpLower(c.name)] = c; });
    function entry(key, sign, name, desc, on) {
      p.entries.push({ key: key, sign: sign, name: name, desc: desc || '', on: on });
      p.details.push(sign + ' ' + name + (desc ? ' ' + desc : ''));
    }
    function step(phase, order, sql, deps, extra) {
      if (deps.length) p.steps.push($.extend({ phase: phase, order: order, sql: sql, deps: deps }, extra));
    }
    var affected = dbcmpMap(); // existing columns that are altered, rebuilt or dropped
    var added = dbcmpMap();
    function colKeys(names, set) {
      return names.map(dbcmpLower).filter(function (n) { return set[n]; }).map(function (n) { return 'col:' + n; });
    }
    function ckNames(ck) {
      if (ck.col) return [ck.col];
      var def = dbcmpLower(ck.def);
      return Object.keys(sCols).concat(Object.keys(tCols)).filter(function (n) { return def.indexOf('[' + n + ']') !== -1; });
    }
    function ixNames(ix) { return ix.cols.map(function (c) { return c.name; }); }
    function ixDesc(ix) { return '(' + dbcmpIxCols(ix, false).map(function (c) { return c.name; }).join(', ') + ')'; }
    function fkNames(fk) { return fk.cols.map(function (c) { return c.col; }); }
    function fkDesc(fk) { return '(' + fkNames(fk).join(', ') + ') → ' + fk.refSchema + '.' + fk.refTable; }

    S.columns.forEach(function (c) {
      var n = dbcmpLower(c.name);
      var t = tCols[n];
      if (!t) {
        added[n] = true;
        entry('col:' + n, '+', c.name, dbcmpColDesc(c, opts), true);
        var note = '';
        if (!c.nullable && !c.dfDef && !c.computed && !c.identity) {
          p.warnings.push(label + '.' + c.name + ': เพิ่มคอลัมน์ NOT NULL ที่ไม่มี DEFAULT จะ error ถ้าตารางมีข้อมูลอยู่แล้ว');
          note = '-- NOT NULL without a default: fails if the table already has rows\n';
        }
        // Plain columns first: computed columns may reference the ones being added.
        step(3, c.computed ? 4 : 3, note + 'ALTER TABLE ' + tbl + ' ADD ' + dbcmpColDef(c, opts, 'create'), ['col:' + n]);
        return;
      }
      if (dbcmpColSig(c, opts) === dbcmpColSig(t, opts)) return;
      if (dbcmpIdentity(c) !== dbcmpIdentity(t)) {
        p.details.push('! ' + c.name + ': เปลี่ยน IDENTITY (ต้องทำเอง)');
        p.warnings.push(label + '.' + c.name + ': เปลี่ยน IDENTITY ด้วย ALTER ไม่ได้ ต้องสร้างตารางใหม่เอง (ไม่ได้ใส่ใน script)');
        return;
      }
      affected[n] = true;
      entry('col:' + n, '~', c.name, dbcmpColDesc(t, opts) + ' → ' + dbcmpColDesc(c, opts), true);
      if (c.computed || t.computed) {
        step(3, 1, 'ALTER TABLE ' + tbl + ' DROP COLUMN ' + dbcmpQn(c.name), ['col:' + n]);
        // The default is added in phase 4 with the other defaults of existing columns.
        step(3, c.computed ? 4 : 3, 'ALTER TABLE ' + tbl + ' ADD ' + dbcmpColDef($.extend({}, c, { dfDef: '' }), opts, 'create'), ['col:' + n]);
      } else {
        step(3, 2, '-- was: ' + dbcmpSafeComment(dbcmpColDesc(t, opts)) + '\nALTER TABLE ' + tbl + ' ALTER COLUMN ' + dbcmpColDef(c, opts, 'alter'), ['col:' + n]);
        if (t.nullable && !c.nullable) p.warnings.push(label + '.' + c.name + ': เปลี่ยนเป็น NOT NULL จะ error ถ้ามีข้อมูลที่เป็น NULL อยู่');
      }
    });
    T.columns.forEach(function (c) {
      var n = dbcmpLower(c.name);
      if (sCols[n]) return;
      affected[n] = true;
      entry('col:' + n, '-', c.name, dbcmpColDesc(c, opts), false);
      p.warnings.push(label + '.' + c.name + ': ลบคอลัมน์ ข้อมูลในคอลัมน์นี้จะหายไป (ค่าเริ่มต้นไม่ได้เลือก)');
      step(3, 0, '-- Data in this column is lost\nALTER TABLE ' + tbl + ' DROP COLUMN ' + dbcmpQn(c.name), ['col:' + n]);
    });

    // Defaults of added columns go inline with ADD, so only existing columns are handled here.
    T.columns.forEach(function (t) {
      if (!t.dfDef) return;
      var n = dbcmpLower(t.name);
      var s = sCols[n];
      var differs = !s || !s.dfDef || dbcmpExpr(s.dfDef) !== dbcmpExpr(t.dfDef) ||
        (!s.dfSys && !t.dfSys && dbcmpLower(s.dfName) !== dbcmpLower(t.dfName));
      if (!differs && !affected[n]) return;
      var deps = affected[n] ? ['col:' + n] : [];
      if (differs && s) {
        deps.push('df:' + n);
        entry('df:' + n, s.dfDef ? '~' : '-', 'Default ' + t.name, s.dfDef ? t.dfDef + ' → ' + s.dfDef : t.dfDef, !!s.dfDef);
      }
      step(1, 0, dbcmpDfDrop(tbl, t), deps);
    });
    S.columns.forEach(function (s) {
      if (!s.dfDef || s.computed) return;
      var n = dbcmpLower(s.name);
      var t = tCols[n];
      if (!t) return;
      var differs = !t.dfDef || dbcmpExpr(s.dfDef) !== dbcmpExpr(t.dfDef) ||
        (!s.dfSys && !t.dfSys && dbcmpLower(s.dfName) !== dbcmpLower(t.dfName));
      if (!differs && !affected[n]) return;
      var deps = affected[n] ? ['col:' + n] : [];
      if (differs) {
        deps.push('df:' + n);
        if (!t.dfDef) entry('df:' + n, '+', 'Default ' + s.name, s.dfDef, true);
      }
      step(4, 3, 'ALTER TABLE ' + tbl + ' ADD ' + (s.dfSys ? '' : 'CONSTRAINT ' + dbcmpQn(s.dfName) + ' ') + 'DEFAULT ' + s.dfDef + ' FOR ' + dbcmpQn(s.name), deps);
    });

    var sIx = dbcmpMap();
    var tIx = dbcmpMap();
    S.indexes.forEach(function (ix) { sIx[dbcmpIxKey(ix)] = ix; });
    T.indexes.forEach(function (ix) { tIx[dbcmpIxKey(ix)] = ix; });
    T.indexes.forEach(function (ix) {
      var k = 'ix:' + dbcmpIxKey(ix);
      var s = sIx[dbcmpIxKey(ix)];
      var changed = !s || dbcmpIxSig(s) !== dbcmpIxSig(ix);
      var deps = colKeys(ixNames(ix), affected);
      if (changed) {
        deps.push(k);
        if (!s) entry(k, '-', dbcmpIxLabel(ix), ixDesc(ix), false);
      }
      // Nonclustered first: dropping the clustered index first would rebuild them all.
      step(1, ix.kind === 'CLUSTERED' ? 1 : 0, dbcmpIxDropSql(tbl, ix), deps,
        ix.pk || ix.uq || ix.unique ? { keyDrop: ixNames(ix).map(dbcmpLower) } : null);
    });
    S.indexes.forEach(function (ix) {
      var k = 'ix:' + dbcmpIxKey(ix);
      var t = tIx[dbcmpIxKey(ix)];
      var changed = !t || dbcmpIxSig(t) !== dbcmpIxSig(ix);
      var deps = colKeys(ixNames(ix), affected);
      if (changed) {
        deps.push(k);
        entry(k, t ? '~' : '+', dbcmpIxLabel(ix), ixDesc(ix), true);
      }
      step(4, ix.kind === 'CLUSTERED' ? 0 : 1, dbcmpIxCreate(tbl, ix), deps, { req: colKeys(ixNames(ix), added) });
    });

    var sCk = dbcmpMap();
    var tCk = dbcmpMap();
    S.checks.forEach(function (ck) { sCk[dbcmpCkKey(ck)] = ck; });
    T.checks.forEach(function (ck) { tCk[dbcmpCkKey(ck)] = ck; });
    T.checks.forEach(function (ck) {
      var k = 'ck:' + dbcmpCkKey(ck);
      var s = sCk[dbcmpCkKey(ck)];
      var changed = !s || dbcmpExpr(s.def) !== dbcmpExpr(ck.def);
      var deps = colKeys(ckNames(ck), affected);
      if (changed) {
        deps.push(k);
        if (!s) entry(k, '-', dbcmpCkLabel(ck), ck.def, false);
      }
      step(1, 0, dbcmpCkDrop(tbl, ck), deps);
    });
    S.checks.forEach(function (ck) {
      var k = 'ck:' + dbcmpCkKey(ck);
      var t = tCk[dbcmpCkKey(ck)];
      var changed = !t || dbcmpExpr(t.def) !== dbcmpExpr(ck.def);
      var deps = colKeys(ckNames(ck), affected);
      if (changed) {
        deps.push(k);
        entry(k, t ? '~' : '+', dbcmpCkLabel(ck), ck.def, true);
      }
      step(4, 2, dbcmpCkCreate(tbl, ck), deps, { req: colKeys(ckNames(ck), added) });
    });

    var sFk = dbcmpMap();
    var tFk = dbcmpMap();
    S.fks.forEach(function (fk) { sFk[dbcmpFkKey(tableKey, fk)] = fk; });
    T.fks.forEach(function (fk) { tFk[dbcmpFkKey(tableKey, fk)] = fk; });
    T.fks.forEach(function (fk) {
      var k = dbcmpFkKey(tableKey, fk);
      var s = sFk[k];
      var changed = !s || dbcmpFkSig(s) !== dbcmpFkSig(fk);
      var deps = colKeys(fkNames(fk), affected);
      if (changed) {
        deps.push(k);
        if (!s) entry(k, '-', dbcmpFkLabel(fk), fkDesc(fk), false);
      }
      step(0, 0, dbcmpFkDrop(tbl, fk), deps);
    });
    S.fks.forEach(function (fk) {
      var k = dbcmpFkKey(tableKey, fk);
      var t = tFk[k];
      var changed = !t || dbcmpFkSig(t) !== dbcmpFkSig(fk);
      var deps = colKeys(fkNames(fk), affected);
      if (changed) {
        deps.push(k);
        entry(k, t ? '~' : '+', dbcmpFkLabel(fk), fkDesc(fk), true);
      }
      step(5, 0, dbcmpFkAdd(tbl, fk), deps, { req: colKeys(fkNames(fk), added) });
    });

    p.changed = !!(p.entries.length || p.warnings.length);
    return p;
  }

  // FKs of other tables (and self references) that point at a key this plan
  // drops: they are dropped first and the source version is put back last.
  function dbcmpCrossFks(tableKey, plan, src, tgt) {
    var keyDrops = plan.steps.filter(function (st) { return st.keyDrop; });
    if (!keyDrops.length) return;
    var allDeps = [];
    keyDrops.forEach(function (st) { allDeps = allDeps.concat(st.deps); });
    function refsMe(fk) { return dbcmpKey(fk.refSchema, fk.refTable) === tableKey; }
    function depsFor(fk) {
      var refs = fk.cols.map(function (c) { return dbcmpLower(c.ref); });
      var deps = [];
      keyDrops.forEach(function (st) {
        if (refs.some(function (r) { return st.keyDrop.indexOf(r) !== -1; })) deps = deps.concat(st.deps);
      });
      return deps;
    }
    // Tables only in the source are created by file 1, so they exist by the time file 2 runs.
    Object.keys(tgt.tables).concat(Object.keys(src.tables).filter(function (k) { return !tgt.tables[k]; })).forEach(function (k) {
      var T2 = tgt.tables[k];
      var S2 = src.tables[k];
      var owner = T2 || S2;
      var otbl = dbcmpFull(owner.schema, owner.name);
      owner.fks.forEach(function (fk) {
        if (!refsMe(fk)) return;
        var deps = depsFor(fk);
        if (deps.length) plan.steps.push({ phase: -1, order: 0, sql: dbcmpFkDrop(otbl, fk), deps: deps });
      });
      // Put back whenever any key is rebuilt; the guard skips FKs that were never dropped.
      if (S2) S2.fks.forEach(function (fk) {
        if (refsMe(fk)) plan.steps.push({ phase: 6, order: 0, sql: dbcmpFkAdd(dbcmpFull(S2.schema, S2.name), fk), deps: allDeps });
      });
    });
  }

  // Script of the ticked changes of one plan, in phase order, each statement in its own batch.
  function dbcmpPlanScript(plan, isOn) {
    var seen = dbcmpMap();
    var steps = plan.steps.filter(function (st) {
      if (!st.deps.some(isOn) || (st.req && !st.req.every(isOn)) || seen[st.sql]) return false;
      seen[st.sql] = true;
      return true;
    });
    steps.sort(function (a, b) { return (a.phase - b.phase) || (a.order - b.order); });
    return steps.length ? steps.map(function (st) { return st.sql; }).join('\nGO\n') + '\nGO\n' : '';
  }

  function dbcmpModNorm(def, ignoreSpace) {
    var s = String(def).replace(/\r\n?/g, '\n');
    return ignoreSpace ? s.replace(/\s+/g, ' ').trim() : s.replace(/[ \t]+$/gm, '').trim();
  }
  function dbcmpSeqType(sq) {
    return dbcmpColType({ type: sq.type, typeSchema: sq.typeSchema, udt: sq.udt, prec: sq.prec, scale: sq.scale, len: 0 });
  }
  function dbcmpSeqProps(sq) {
    var cache = Number(sq.cacheSize);
    return [
      ['AS', dbcmpSeqType(sq)],
      ['INCREMENT BY', dbcmpNum(sq.incr, '1')],
      ['MINVALUE', dbcmpNum(sq.min, '') || 'NO MINVALUE'],
      ['MAXVALUE', dbcmpNum(sq.max, '') || 'NO MAXVALUE'],
      ['CYCLE', sq.cycle ? 'CYCLE' : 'NO CYCLE'],
      ['CACHE', sq.cached ? 'CACHE' + (cache > 0 ? ' ' + cache : '') : 'NO CACHE']
    ];
  }
  // INCREMENT onwards; the part ALTER SEQUENCE can change.
  function dbcmpSeqOptions(sq) {
    return dbcmpSeqProps(sq).slice(1).map(function (p) {
      return p[0] === 'INCREMENT BY' || (p[0].slice(-5) === 'VALUE' && p[1].indexOf('NO ') !== 0) ? p[0] + ' ' + p[1] : p[1];
    }).join(' ');
  }
  function dbcmpSeqCreate(sq) {
    var start = dbcmpNum(sq.start, '') || dbcmpNum(sq.min, '1');
    return 'CREATE SEQUENCE ' + dbcmpFull(sq.schema, sq.name) + ' AS ' + dbcmpSeqType(sq) + ' START WITH ' + start + ' ' + dbcmpSeqOptions(sq);
  }
  // START WITH is ignored on purpose: restarting would reset the live counter in the target.
  function dbcmpSeqPlan(s, t) {
    var sp = dbcmpSeqProps(s);
    var tp = dbcmpSeqProps(t);
    var p = { details: [], warnings: [], sql: '' };
    sp.forEach(function (x, i) {
      if (dbcmpLower(x[1]) !== dbcmpLower(tp[i][1])) p.details.push('~ ' + x[0] + ': ' + tp[i][1] + ' → ' + x[1]);
    });
    if (!p.details.length) return p;
    if (dbcmpLower(sp[0][1]) !== dbcmpLower(tp[0][1])) {
      p.warnings.push('Sequence ' + s.schema + '.' + s.name + ': เปลี่ยนชนิดข้อมูลด้วย ALTER ไม่ได้ ต้อง DROP/CREATE เอง (ไม่ได้ใส่ใน script)');
    } else {
      p.sql = 'ALTER SEQUENCE ' + dbcmpFull(s.schema, s.name) + ' ' + dbcmpSeqOptions(s);
    }
    return p;
  }

  // Table types cannot be altered, so any difference means DROP + CREATE.
  function dbcmpTypeCreate(tt, opts) {
    var parts = tt.columns.map(function (c) { return dbcmpColDef($.extend({}, c, { dfSys: true }), opts, 'create'); });
    tt.indexes.forEach(function (ix) {
      var keys = dbcmpIxCols(ix, false).map(function (c) { return dbcmpQn(c.name) + (c.desc ? ' DESC' : ' ASC'); }).join(', ');
      var type = ix.kind === 'CLUSTERED' ? 'CLUSTERED' : 'NONCLUSTERED';
      if (ix.pk) parts.push('PRIMARY KEY ' + type + ' (' + keys + ')');
      else if (ix.uq) parts.push('UNIQUE ' + type + ' (' + keys + ')');
      else parts.push('INDEX ' + dbcmpQn(ix.name) + ' ' + type + ' (' + keys + ')');
    });
    tt.checks.forEach(function (ck) { parts.push('CHECK ' + ck.def); });
    return 'CREATE TYPE ' + dbcmpFull(tt.schema, tt.name) + ' AS TABLE (\n    ' + parts.join(',\n    ') + '\n)';
  }
  function dbcmpTypeUsers(tt) {
    return tt.usedBy.map(function (u) { return u.schema + '.' + u.name; });
  }

  // Database part of a three-part name (db.schema.object or db..object). Only
  // the database name is consumed, so it can be replaced on its own; groups
  // 3/4 are the object name.
  var DBCMP_RE_DBREF = /(?:\[([^\]]+)\]|([A-Za-z_][\w@#$]*))(?=[ \t]*\.[ \t]*(?:\[[^\]]*\]|[A-Za-z_][\w@#$]*)?[ \t]*\.[ \t]*(?:\[([^\]]+)\]|([A-Za-z_][\w@#$]*)))/g;
  // alias.column.value(...) and friends are XML methods, not db.schema.object.
  var DBCMP_XML_METHODS = { value: true, query: true, nodes: true, exist: true, modify: true };
  // Calls fn(dbName, objectName) for every database reference in a definition.
  function dbcmpEachDbRef(def, skip, fn) {
    var m;
    DBCMP_RE_DBREF.lastIndex = 0;
    while ((m = DBCMP_RE_DBREF.exec(def))) {
      var name = m[1] || m[2];
      var obj = m[3] || m[4];
      // schema.table.column also has three parts; a known schema is not a database.
      if (skip[dbcmpLower(name)] || (!m[3] && DBCMP_XML_METHODS[dbcmpLower(obj)] === true)) continue;
      fn(name, obj);
    }
  }
  function dbcmpExternalDbs(def, skip) {
    var out = dbcmpMap();
    dbcmpEachDbRef(def, skip, function (name) { out[dbcmpLower(name)] = name; });
    return out;
  }
  function dbcmpSchemaNames(src, tgt) {
    var names = dbcmpMap();
    ['dbo', 'sys', 'information_schema'].concat(Object.keys(src.schemas), Object.keys(tgt.schemas)).forEach(function (n) { names[n] = true; });
    [src, tgt].forEach(function (db) {
      Object.keys(db.tables).concat(Object.keys(db.modules)).forEach(function (k) { names[k.split('.')[0]] = true; });
    });
    return names;
  }
  // Rewrites database names per map (lower-case source name -> target name);
  // dynamic SQL inside string literals is rewritten too.
  function dbcmpApplyDbMap(def, map, onReplace) {
    if (!map || !Object.keys(map).length) return def;
    return def.replace(DBCMP_RE_DBREF, function (whole, bracketed, plain) {
      var to = map[dbcmpLower(bracketed || plain)];
      if (typeof to !== 'string') return whole;
      if (onReplace) onReplace();
      return bracketed === undefined && /^[A-Za-z_][\w@#$]*$/.test(to) ? to : dbcmpQn(to);
    });
  }
  // dbs: lower-case name -> { name, objs } as collected by dbcmpConvertScript.
  // Returns one row per database name the target never uses, with the name
  // the target uses for the same referenced objects (the likely prod name).
  function dbcmpSuggestDbMap(dbs, tgt) {
    var tgtDbs = dbcmpMap();
    var byObject = dbcmpMap(); // object -> { db -> display name }
    if (tgt) {
      var skip = dbcmpSchemaNames(tgt, tgt);
      Object.keys(tgt.modules).forEach(function (k) {
        dbcmpEachDbRef(tgt.modules[k].def, skip, function (name, obj) {
          var d = dbcmpLower(name);
          var o = dbcmpLower(obj);
          tgtDbs[d] = true;
          (byObject[o] = byObject[o] || dbcmpMap())[d] = name;
        });
      });
    }
    return Object.keys(dbs).filter(function (d) { return !tgtDbs[d]; }).sort().map(function (d) {
      var votes = dbcmpMap();
      var names = dbcmpMap();
      Object.keys(dbs[d].objs).forEach(function (o) {
        var cands = byObject[o];
        if (!cands) return;
        Object.keys(cands).forEach(function (c) {
          votes[c] = (votes[c] || 0) + 1;
          names[c] = cands[c];
        });
      });
      var best = Object.keys(votes).sort(function (a, b) { return votes[b] - votes[a]; })[0];
      return { key: d, name: dbs[d].name, count: dbs[d].count, suggest: best ? names[best] : '' };
    });
  }

  var DBCMP_MODULE_KINDS = dbcmpMap();
  DBCMP_MODULE_KINDS.VIEW = 'View';
  DBCMP_MODULE_KINDS.PROC = 'Procedure';
  DBCMP_MODULE_KINDS.PROCEDURE = 'Procedure';
  DBCMP_MODULE_KINDS.FUNCTION = 'Function';
  DBCMP_MODULE_KINDS.TRIGGER = 'Trigger';
  // Three-part matches that are not databases to rename: linked servers and URL hosts.
  var DBCMP_IGNORE_DBS = ['hq-db-v07', 'pis', 'www'];
  // Rewrites a generated script in place for deployment over existing objects:
  // the leading CREATE of each view/procedure/function batch becomes ALTER and
  // database names are mapped. CREATE TYPE has no ALTER form, so it gets an
  // existence guard instead, and sp_addextendedproperty batches are dropped.
  // Every other character, including batches of other kinds, is passed
  // through untouched.
  // opts: map (lower-case db -> new name), exists(schema, name) -> false is
  // listed in stats.missing; those objects are created by the new-objects file.
  // opts.mode: 'both' (default), 'prefix' (database names only) or 'alter'
  // (CREATE -> ALTER, type guards and property removal only).
  function dbcmpConvertScript(text, opts) {
    var doAlter = opts.mode !== 'prefix';
    var doRename = opts.mode !== 'alter';
    var parts = []; // batch, GO line, batch, GO line, ...
    var pos = 0;
    dbcmpGoLines(text).forEach(function (g) {
      parts.push(text.slice(pos, g.index), text.slice(g.index, g.end));
      pos = g.end;
    });
    parts.push(text.slice(pos));

    var skip = dbcmpMap();
    skip.dbo = skip.sys = skip.information_schema = true;
    DBCMP_IGNORE_DBS.forEach(function (n) { skip[n] = true; });
    var mods = [];
    var typeDefs = [];
    var stats = { types: dbcmpMap(), alter: 0, missing: [], replaced: 0, guarded: 0, removed: 0, dbs: dbcmpMap(), others: dbcmpMap() };
    for (var i = 0; i < parts.length; i += 2) {
      var head = dbcmpTokenize(parts[i], 0, parts[i].length, 12);
      if (!head.length) continue;
      var first = head[0];
      var cur = new DbcmpCursor(parts[i], head, 1);
      if (first.k === 'w' && first.u === 'CREATE') {
        if (cur.isW('OR') && cur.isW('ALTER', 1)) cur.i += 2;
        var kind = cur.peek();
        var label = kind && kind.k === 'w' ? DBCMP_MODULE_KINDS[kind.u] : undefined;
        var verbEnd = head[cur.i - 1].e;
        cur.i++;
        var isType = !!kind && kind.k === 'w' && kind.u === 'TYPE';
        var name = label || isType ? cur.name() : null;
        if (name) {
          var schema = name.length > 1 ? name[name.length - 2] : 'dbo';
          if (isType) {
            typeDefs.push({ index: i, s: first.s, schema: schema, name: name[name.length - 1] });
            continue;
          }
          mods.push({ index: i, s: first.s, e: verbEnd, label: label, schema: schema, name: name[name.length - 1] });
          skip[dbcmpLower(schema)] = true;
          continue;
        }
      }
      if (first.k !== 'w' || first.u === 'SET' || first.u === 'USE') continue;
      // Reported so the user knows what else the file will run, e.g. CREATE TYPE.
      var words = head.slice(0, 4).filter(function (t) { return t.k === 'w' || t.k === 'q'; });
      var key = /^EXEC(UTE)?$/.test(first.u) ? 'EXEC ' + words[words.length - 1].v : first.u + (head[1].k === 'w' ? ' ' + head[1].u : '');
      // Designer metadata; fails on a target that already has the property.
      if (doAlter && key.toLowerCase() === 'exec sp_addextendedproperty') {
        parts[i] = '';
        if (i + 1 < parts.length) parts[i + 1] = '';
        stats.removed++;
        continue;
      }
      stats.others[key] = (stats.others[key] || 0) + 1;
    }

    mods.forEach(function (md) {
      var b = parts[md.index];
      var exists = !opts.exists || opts.exists(md.schema, md.name);
      stats.types[md.label] = (stats.types[md.label] || 0) + 1;
      if (doAlter) {
        stats.alter++;
        if (!exists) stats.missing.push(md.schema + '.' + md.name);
      }
      var tail = b.slice(md.e);
      dbcmpEachDbRef(tail, skip, function (db, obj) {
        var d = dbcmpLower(db);
        var row = stats.dbs[d] = stats.dbs[d] || { name: db, count: 0, objs: dbcmpMap() };
        row.count++;
        row.objs[dbcmpLower(obj)] = true;
      });
      if (doRename) tail = dbcmpApplyDbMap(tail, opts.map, function () { stats.replaced++; });
      parts[md.index] = b.slice(0, md.s) + (doAlter ? 'ALTER' : b.slice(md.s, md.e)) + tail;
    });
    var eol = text.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
    function lit(v) { return "N'" + v.replace(/'/g, "''") + "'"; }
    if (doAlter) typeDefs.forEach(function (td) {
      var b = parts[td.index];
      var guard = 'IF NOT EXISTS (SELECT 1 FROM sys.types WHERE is_user_defined = 1 AND name = ' + lit(td.name) + ' AND schema_id = SCHEMA_ID(' + lit(td.schema) + '))';
      parts[td.index] = b.slice(0, td.s) + guard + eol + b.slice(td.s);
      stats.guarded++;
    });
    return { text: parts.join(''), stats: stats };
  }

  function dbcmpCompare(src, tgt, opts) {
    var items = [];
    var id = 0;
    var schemaNames = dbcmpSchemaNames(src, tgt);
    var tgtDbs = dbcmpMap();
    Object.keys(tgt.modules).forEach(function (k) {
      var found = dbcmpExternalDbs(tgt.modules[k].def, schemaNames);
      Object.keys(found).forEach(function (d) { tgtDbs[d] = true; });
    });
    // Test/dev scripts often point at test copies of other databases; these are the names the target never uses.
    function unknownDbs(def) {
      var found = dbcmpExternalDbs(def, schemaNames);
      return Object.keys(found).filter(function (d) { return !tgtDbs[d]; }).map(function (d) { return found[d]; });
    }
    function allKeys(a, b) { return Object.keys(a).concat(Object.keys(b).filter(function (k) { return !a[k]; })); }

    allKeys(src.sequences, tgt.sequences).forEach(function (k) {
      var s = src.sequences[k];
      var t = tgt.sequences[k];
      var base = { id: id++, kind: 'sequence', typeLabel: 'Sequence', rank: -3, key: k, schema: (s || t).schema, name: (s || t).name, src: s, tgt: t, warnings: [] };
      if (s && !t) items.push($.extend(base, { status: 'add', checked: true, details: [dbcmpSeqCreate(s)] }));
      else if (!s && t) items.push($.extend(base, { status: 'drop', checked: false, details: [] }));
      else {
        var plan = dbcmpSeqPlan(s, t);
        if (plan.details.length) items.push($.extend(base, { status: 'change', checked: true, details: plan.details, warnings: plan.warnings, plan: plan }));
      }
    });

    allKeys(src.tableTypes, tgt.tableTypes).forEach(function (k) {
      var s = src.tableTypes[k];
      var t = tgt.tableTypes[k];
      var base = { id: id++, kind: 'tabletype', typeLabel: 'Table type', rank: -2, key: k, schema: (s || t).schema, name: (s || t).name, src: s, tgt: t };
      if (s && !t) {
        items.push($.extend(base, { status: 'add', checked: true, warnings: [],
          details: s.columns.map(function (c) { return '+ ' + c.name + ' ' + dbcmpColDesc(c, opts); }) }));
        return;
      }
      var users = dbcmpTypeUsers(t);
      var usersNote = users.length ? ' พร้อม DROP/สร้างใหม่ object ที่ใช้: ' + users.join(', ') : '';
      if (!s) {
        items.push($.extend(base, { status: 'drop', checked: false, details: [],
          warnings: users.length ? ['Table type ' + t.schema + '.' + t.name + ': ถูกใช้โดย ' + users.join(', ')] : [] }));
      } else if (dbcmpTypeCreate(s, opts).toLowerCase() !== dbcmpTypeCreate(t, opts).toLowerCase()) {
        var details = dbcmpTablePlan(s, t, opts).details;
        items.push($.extend(base, { status: 'change', checked: true, details: details.length ? details : ['~ โครงสร้างเปลี่ยน'],
          warnings: ['Table type ' + s.schema + '.' + s.name + ': แก้ไขไม่ได้ ต้อง DROP แล้ว CREATE ใหม่' + usersNote] }));
      }
    });

    var tableKeys = Object.keys(src.tables).concat(Object.keys(tgt.tables).filter(function (k) { return !src.tables[k]; }));
    tableKeys.forEach(function (k) {
      var s = src.tables[k];
      var t = tgt.tables[k];
      var base = { id: id++, kind: 'table', typeLabel: 'Table', rank: -1, key: k, schema: (s || t).schema, name: (s || t).name, src: s, tgt: t };
      if (s && !t) {
        items.push($.extend(base, { status: 'add', checked: true, details: s.columns.map(function (c) { return '+ ' + c.name + ' ' + dbcmpColDesc(c, opts); }), warnings: [] }));
      } else if (!s && t) {
        items.push($.extend(base, { status: 'drop', checked: false, details: [], warnings: ['ตาราง ' + t.schema + '.' + t.name + ': ลบตาราง ข้อมูลทั้งหมดจะหายไป'] }));
      } else {
        var plan = dbcmpTablePlan(s, t, opts);
        dbcmpCrossFks(k, plan, src, tgt);
        if (plan.changed) items.push($.extend(base, { status: 'change', checked: true, details: plan.details, warnings: plan.warnings, plan: plan }));
      }
    });

    var modKeys = Object.keys(src.modules).concat(Object.keys(tgt.modules).filter(function (k) { return !src.modules[k]; }));
    modKeys.forEach(function (k) {
      var s = src.modules[k];
      var t = tgt.modules[k];
      var m = s || t;
      var base = { id: id++, kind: 'module', typeLabel: DBCMP_MODULE_TYPES[m.type].label, rank: DBCMP_MODULE_TYPES[m.type].rank, key: k,
        schema: m.schema, name: m.name, src: s, tgt: t, details: [], warnings: [] };
      var item = null;
      // Compared after the database names are mapped, so a module that only differs by them is not a change.
      var def = s ? dbcmpApplyDbMap(s.def, opts.dbMap) : '';
      if (s && !t) item = $.extend(base, { status: 'add', checked: true });
      else if (!s && t) item = $.extend(base, { status: 'drop', checked: false });
      else if (s.type !== t.type || dbcmpModNorm(def, opts.ignoreSpace) !== dbcmpModNorm(t.def, opts.ignoreSpace)) {
        item = $.extend(base, { status: 'change', checked: true, typeChanged: s.type !== t.type });
      } else {
        // Unchanged modules are listed too: the source is scripted in full.
        item = $.extend(base, { status: 'same', checked: false });
      }
      item.def = def;
      // The object's text as it is in the source file, header and SET batches included.
      // Only new objects are scripted from it, so the others skip the rewrite.
      item.script = item.status === 'add' && typeof s.script === 'string' ? dbcmpApplyDbMap(s.script, opts.dbMap) : null;
      item.unmapped = s ? unknownDbs(def) : [];
      if (item.unmapped.length) {
        item.warnings.push(m.schema + '.' + m.name + ': อ้างอิงฐานข้อมูล ' + item.unmapped.join(', ') + ' ซึ่งฝั่งปลายทางไม่ได้ใช้');
      }
      items.push(item);
    });

    var statusRank = { add: 0, change: 1, same: 2, drop: 3 };
    items.sort(function (a, b) {
      return (a.rank - b.rank) || (statusRank[a.status] - statusRank[b.status]) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    });
    return items;
  }

  // CREATE script of one table: columns, then keys/indexes and checks. Foreign
  // keys are returned apart so the file adds them after every new table exists.
  function dbcmpTableScript(S, opts) {
    var tbl = dbcmpFull(S.schema, S.name);
    var out = ['CREATE TABLE ' + tbl + ' (\n    ' + S.columns.map(function (c) { return dbcmpColDef(c, opts, 'create'); }).join(',\n    ') + '\n)'];
    S.indexes.slice().sort(function (a, b) { return (b.kind === 'CLUSTERED') - (a.kind === 'CLUSTERED'); })
      .forEach(function (ix) { out.push(dbcmpIxCreate(tbl, ix)); });
    S.checks.forEach(function (ck) { out.push(dbcmpCkCreate(tbl, ck)); });
    return {
      create: out.join('\nGO\n') + '\nGO\n',
      fks: S.fks.map(function (fk) { return dbcmpFkCreate(tbl, fk) + '\nGO\n'; }).join('')
    };
  }

  function initDbCompareView() {
    var $fileInput = $('#dbcmp-file-input');
    var $statusEl = $('#dbcmp-status');
    var $tables = $('#dbcmp-new-tables');
    var $cols = $('#dbcmp-new-cols');
    var $newMods = $('#dbcmp-new-mods');
    var $mapBox = $('#dbcmp-dbmap');
    var $mapRows = $('#dbcmp-dbmap-rows');
    var $modSummary = $('#dbcmp-mods-summary');
    var DBMAP_KEY = 'toolbox.dbcmpDbMap';
    var MODE_KEY = 'toolbox.dbcmpModsMode';
    var MODS_MODES = ['both', 'prefix', 'alter'];
    var modsMode = MODS_MODES.indexOf(storeGet(MODE_KEY)) >= 0 ? storeGet(MODE_KEY) : 'both';
    var mapRows = []; // { key, name, count, suggest, value }
    // Script files carry no collation, so it is never part of the comparison.
    var OPTS = { ignoreSpace: true, ignoreCollation: true };
    // Only the parsed schema is kept per side; the file text is dropped after parsing.
    var sides = { source: null, target: null }; // { file, db, error }
    var scripts = { tables: [], tableFks: [], cols: [], newmods: [] };
    var $warnings = $('#dbcmp-warnings');
    // Unticked rows, kept across re-runs: object key, and 'object key|change' for card 2
    // (cols holds true = unticked, false = ticked, so changes that start unticked can be ticked).
    var skipped = { tables: dbcmpMap(), cols: dbcmpMap(), newmods: dbcmpMap() };
    var tableRows = []; // { key, sql, $check, $head }
    var newmodRows = []; // { key, sql, $check, $head }
    var colRows = []; // { cols: [{ key, $check, $li }], script(), $check, $head, $pre }
    // The view/procedure script is converted as text, so its content is kept.
    var modFile = null; // { side, db, file, text, error, out }, built from the Source side
    var last = null; // { src, tgt }
    var fileTarget = null;

    function setStatus(msg, kind) {
      $statusEl.text(msg || '');
      $statusEl.removeClass('text-good text-bad text-inksoft');
      if (kind === 'good') $statusEl.addClass('text-good');
      else if (kind === 'bad') $statusEl.addClass('text-bad');
      else $statusEl.addClass('text-inksoft');
    }
    function renderSide(side) {
      var s = sides[side];
      var $meta = $('#dbcmp-' + side + '-meta').removeClass('text-bad');
      $('#dbcmp-' + side + '-name').text(s ? s.file : 'ยังไม่ได้เลือกไฟล์');
      if (!s) $meta.text('');
      else if (s.error) $meta.addClass('text-bad').text(s.error);
      else if (!s.db) $meta.text('กำลังอ่านไฟล์...');
      else $meta.text('ตาราง ' + s.db.tableCount.toLocaleString() + ' · View/Procedure/Function ' + s.db.moduleCount.toLocaleString());
    }
    function reset() {
      last = null;
      scripts = { tables: [], tableFks: [], cols: [], newmods: [] };
      $warnings.empty().attr('hidden', true);
      tableRows = [];
      colRows = [];
      newmodRows = [];
      // The cards stay on screen so card 4 can be used without a comparison.
      [$tables, $cols, $newMods].forEach(function ($list) {
        $list.empty().append($('<div>').addClass('px-4 py-2.5 text-inkfaint').text('เลือกไฟล์ Source / Target แล้วกดเปรียบเทียบ'));
      });
      syncScripts();
      setStatus('', 'neutral');
    }
    // Only files that would have content are counted, e.g. 3 when card 4 has no file.
    function updateDownloadAll() {
      var n = ['tables', 'cols', 'newmods', 'mods'].filter(function (k) { return !!allScript(k); }).length;
      $('#dbcmp-download-all-label').text(n ? 'ดาวน์โหลดทั้งหมด (' + n + ' ไฟล์)' : 'ดาวน์โหลดทั้งหมด');
      $('#btn-dbcmp-download-all').prop('disabled', !n).toggleClass('opacity-50 cursor-not-allowed', !n);
    }

    async function copyText(text, $btn) {
      if (!text) return;
      var ok = true;
      try { await navigator.clipboard.writeText(text); } catch (err) { ok = false; }
      var $label = $btn.find('span');
      var orig = $label.data('orig') || $label.text();
      $label.data('orig', orig).text(ok ? 'คัดลอกแล้ว' : 'คัดลอกไม่ได้');
      setTimeout(function () { $label.text(orig); }, 1600);
    }
    // BOM so SSMS reads the file as UTF-8; without it Thai text is taken for ANSI and corrupted.
    function sqlBlob(text) { return new Blob(['﻿', text], { type: 'application/sql;charset=utf-8' }); }
    function fileStamp() {
      var d = new Date();
      function pad(n) { return (n < 10 ? '0' : '') + n; }
      return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes());
    }
    var KINDS = {
      tables: { title: 'New tables', file: '1_new_table_' },
      cols: { title: 'Changes to existing tables and sequences', file: '2_new_field_' },
      newmods: { title: 'New views / procedures / functions', file: '3_new_view_sp_' },
      mods: { title: '', file: '4_view_sp_' }
    };
    function kindOf($btn) {
      var k = $btn.data('kind');
      return k === 'cols' || k === 'newmods' || k === 'mods' ? k : 'tables';
    }
    function allScript(kind) {
      // The converted view/procedure script goes out as is: no header, nothing added.
      if (kind === 'mods') return modFile && modFile.out ? modFile.out.text : '';
      if (!last || !scripts[kind].length) return '';
      // New objects go out exactly as in the source file: no header, line breaks untouched.
      if (kind === 'newmods') {
        return scripts.newmods.map(function (s) { return /\n$/.test(s) ? s : s + (s.indexOf('\r\n') >= 0 ? '\r\n' : '\n'); }).join('');
      }
      var head = '/*\n  ' + KINDS[kind].title + '\n  Source : ' + dbcmpSafeComment(last.src.name) +
        '\n  Target : ' + dbcmpSafeComment(last.tgt.name) + '\n  Run against the TARGET database.\n*/\n';
      var body = scripts[kind];
      // A new table may reference another new table, so every FK goes after all CREATE TABLE batches.
      if (kind === 'tables' && scripts.tableFks.length) body = body.concat(['-- Foreign keys of the new tables'], scripts.tableFks);
      return (head + body.join('\n')).replace(/\r?\n/g, '\r\n');
    }
    // Separate files, not a zip: each one is run on its own, in file-name order.
    async function saveFiles(kinds, report) {
      var stamp = fileStamp();
      var files = [];
      kinds.forEach(function (kind) {
        var text = allScript(kind);
        if (text) files.push({ name: KINDS[kind].file + stamp + '.sql', blob: sqlBlob(text) });
      });
      if (!files.length) { report('ไม่มี script ให้ดาวน์โหลด', 'bad'); return; }
      try {
        for (var i = 0; i < files.length; i++) {
          if (CLAUDE_MODE) {
            if (!claudeDownloads) throw new Error('การบันทึกไฟล์ไม่พร้อมใช้งานในมุมมองนี้');
            await claudeDownloads.save({ filename: files[i].name, data: files[i].blob });
          } else {
            triggerBlobDownload(files[i].name, files[i].blob);
            // Browsers drop downloads fired in the same tick.
            await new Promise(function (resolve) { setTimeout(resolve, 300); });
          }
        }
        report('ดาวน์โหลดแล้ว ' + files.length + ' ไฟล์: ' + files.map(function (f) { return f.name; }).join(', '), 'good');
      } catch (err) {
        report(err && err.message ? err.message : 'บันทึกไฟล์ไม่สำเร็จ', 'bad');
      }
    }

    // ----- View / procedure / function script: CREATE -> ALTER and database names -----
    function loadSavedMap() {
      try {
        var o = JSON.parse(storeGet(DBMAP_KEY) || '{}');
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
      } catch (e) { return {}; }
    }
    // The name is written into scripts, including inside string literals.
    function validDbName(v) { return /^[^'\[\]\r\n]{1,128}$/.test(v); }
    function currentMap() {
      var map = dbcmpMap();
      mapRows.forEach(function (r) {
        var v = r.value.trim();
        if (v && validDbName(v) && dbcmpLower(v) !== r.key) map[r.key] = v;
      });
      return map;
    }
    function targetDb() { return sides.target && sides.target.db ? sides.target.db : null; }
    function convert() {
      var tgt = targetDb();
      return dbcmpConvertScript(modFile.text, {
        mode: modsMode,
        map: currentMap(),
        exists: tgt ? function (schema, name) { return !!tgt.modules[dbcmpKey(schema, name)]; } : null
      });
    }
    function line(cls, text) { return $('<div>').addClass('break-all ' + cls).text(text); }
    function renderModSummary() {
      $modSummary.empty();
      var ready = !!(modFile && modFile.out);
      $('#btn-dbcmp-mods-save').prop('disabled', !ready).toggleClass('opacity-50 cursor-not-allowed', !ready);
      updateDownloadAll();
      $('#dbcmp-mods-name').text(modFile ? 'Source: ' + modFile.file : 'ยังไม่ได้เลือกไฟล์ Source');
      if (!modFile) return;
      if (modFile.error) { $modSummary.append(line('text-bad', modFile.error)); return; }
      if (!modFile.out) { $modSummary.append(line('text-inksoft', 'กำลังอ่านไฟล์...')); return; }
      var st = modFile.out.stats;
      var types = Object.keys(st.types).map(function (t) { return t + ' ' + st.types[t].toLocaleString(); });
      $modSummary.append(line('text-ink font-semibold', 'พบ ' + (types.join(' · ') || 'ไม่พบ View / Procedure / Function')));
      var done = [];
      if (modsMode !== 'prefix') done.push('เปลี่ยน CREATE เป็น ALTER ' + st.alter.toLocaleString() + ' ตัว');
      if (modsMode !== 'alter') done.push('เปลี่ยนชื่อ DB ' + st.replaced.toLocaleString() + ' จุด');
      $modSummary.append(line('text-good', done.join(' · ')));
      // In prefix mode CREATE is kept, so objects missing on the target are fine.
      if (modsMode !== 'prefix' && !targetDb()) {
        $modSummary.append(line('text-inksoft', 'ยังไม่ได้เลือกไฟล์ Target จึงตรวจไม่ได้ว่าตัวไหนยังไม่มีบน Target (ตัวที่ยังไม่มีจะ error ตอนรัน)'));
      } else if (st.missing.length) {
        $modSummary.append(line('text-accentdeep', 'ยังไม่มีในไฟล์ Target ' + st.missing.length.toLocaleString() + ' ตัว ต้องรันไฟล์ ' + KINDS.newmods.file + '*.sql ก่อน: ' + st.missing.join(', ')));
      }
      if (st.guarded) $modSummary.append(line('text-good', 'เพิ่ม IF NOT EXISTS หน้า CREATE TYPE ' + st.guarded.toLocaleString() + ' ตัว (มีอยู่แล้วบน Target จะข้าม ไม่ error)'));
      if (st.removed) $modSummary.append(line('text-good', 'ตัด EXEC sp_addextendedproperty ออก ' + st.removed.toLocaleString() + ' batch'));
      var others = Object.keys(st.others).map(function (k) { return k + ' ' + st.others[k].toLocaleString(); });
      if (others.length) $modSummary.append(line('text-bad', 'ไม่ได้แก้ไข (คงไว้ตามไฟล์เดิม): ' + others.join(' · ')));
    }
    // Card 4 works on the Source file: its view/procedure/function/type scripts,
    // in file order and as written, become the text to convert.
    function sourceModFile() {
      var s = sides.source;
      if (!s) return null;
      if (modFile && modFile.side === s && modFile.db === s.db && modFile.srcError === s.error) return modFile;
      var mf = { side: s, db: s.db, srcError: s.error, file: s.file, text: '', error: s.error, out: null };
      if (s.db && !s.error) {
        if (!s.db.scripts.length) {
          mf.error = 'ไม่พบ View / Procedure / Function ใน Source (ต้องเป็นไฟล์จาก SSMS Generate Scripts ไม่ใช่ Query extract)';
        } else {
          var eol = s.db.scripts[0].indexOf('\r\n') >= 0 ? '\r\n' : '\n';
          mf.text = s.db.scripts.map(function (t) { return /\n$/.test(t) ? t : t + eol; }).join('');
        }
      }
      return mf;
    }
    // Rebuilds the database rows from the file, then converts with them.
    function refreshMods() {
      modFile = sourceModFile();
      mapRows = [];
      $mapRows.empty();
      if (modFile && modFile.text) {
        var saved = loadSavedMap();
        // First pass without a map only collects the database names in the file; it depends on the source text only.
        var found = modFile.found || (modFile.found = dbcmpConvertScript(modFile.text, { mode: 'both', map: null, exists: null }).stats.dbs);
        dbcmpSuggestDbMap(found, targetDb()).forEach(function (r) {
          var sv = Object.prototype.hasOwnProperty.call(saved, r.key) ? saved[r.key] : null;
          r.value = typeof sv === 'string' ? sv : r.suggest;
          mapRows.push(r);
          var $input = $('<input type="text">').attr({ spellcheck: 'false', maxlength: 128, placeholder: 'เว้นว่าง = ไม่เปลี่ยน', 'aria-label': 'ชื่อ DB ใหม่ของ ' + r.name })
            .addClass('flex-1 min-w-[140px] bg-surface border border-line rounded-lg px-2.5 py-1 text-[12.5px] font-mono text-ink outline-none focus:border-accent')
            .val(r.value)
            .on('change', function () {
              r.value = this.value;
              $input.toggleClass('border-bad', !!r.value.trim() && !validDbName(r.value.trim()));
              var all = loadSavedMap();
              all[r.key] = r.value.trim();
              storeSet(DBMAP_KEY, JSON.stringify(all));
              modFile.out = convert();
              renderModSummary();
              // New objects are scripted with the same names.
              if (last) run();
            });
          $mapRows.append($('<div>').addClass('flex items-center gap-2.5 flex-wrap px-4 py-1.5 border-b border-line').append(
            $('<span>').addClass('w-[220px] max-w-full font-mono text-[12.5px] font-semibold text-ink break-all').text(r.name),
            $('<i>').addClass('bi bi-arrow-right text-inkfaint leading-none'),
            $input,
            $('<span>').addClass('flex-none text-[11.5px] text-inkfaint').text(r.count.toLocaleString() + ' จุด' + (r.suggest ? ' · พบใน Target: ' + r.suggest : ''))
          ));
        });
        modFile.out = convert();
      }
      $mapBox.attr('hidden', !mapRows.length || modsMode === 'alter');
      renderModSummary();
    }
    $('#dbcmp-mods-mode').val(modsMode).on('change', function () {
      modsMode = MODS_MODES.indexOf(this.value) >= 0 ? this.value : 'both';
      storeSet(MODE_KEY, modsMode);
      $mapBox.attr('hidden', !mapRows.length || modsMode === 'alter');
      if (modFile && modFile.text) modFile.out = convert();
      renderModSummary();
    });

    function makeCheck(on, label) {
      return $('<input type="checkbox">').addClass('accent-accent w-[15px] h-[15px] flex-none cursor-pointer')
        .attr('aria-label', label).prop('checked', on)
        .on('click keydown', function (e) { e.stopPropagation(); });
    }
    // A clickable row; clicking it shows the script underneath, the button copies it.
    // script may be a function when the row's script depends on its checkboxes.
    function makeEntry($head, script, $check) {
      function text() { return typeof script === 'function' ? script() : script; }
      // Filled on first open: hundreds of hidden full scripts make the DOM heavy.
      var $pre = $('<pre>').addClass('m-0 px-4 py-3 bg-surface2 border-b border-line font-mono text-[12px] leading-relaxed whitespace-pre overflow-auto max-h-[420px]').attr('hidden', true);
      var $caret = $('<i>').addClass('bi bi-chevron-right flex-none text-inkfaint leading-none');
      var $copy = $('<button type="button">').addClass('flex-none flex items-center gap-1 bg-surface border border-line text-ink text-[11.5px] font-bold px-2 py-0.5 rounded-lg cursor-pointer hover:border-accent hover:text-accentdeep')
        .append($('<i>').addClass('bi bi-clipboard leading-none'), $('<span>').text('คัดลอก'))
        .on('click', function (e) { e.stopPropagation(); copyText(text(), $copy); });
      var $row = $('<div>').attr({ role: 'button', tabindex: 0, 'aria-expanded': 'false' })
        .addClass('flex items-center gap-2.5 px-4 py-2 border-b border-line cursor-pointer hover:bg-surface2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent')
        .append($check || [], $caret, $head, $copy);
      function toggle() {
        var open = $pre.is('[hidden]');
        if (open) $pre.text(text());
        $pre.attr('hidden', !open);
        $row.attr('aria-expanded', open ? 'true' : 'false');
        $caret.toggleClass('bi-chevron-right', !open).toggleClass('bi-chevron-down', open);
      }
      $row.on('click', toggle).on('keydown', function (e) {
        if (e.target !== this || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        toggle();
      });
      return [$row, $pre];
    }

    // Database names for new objects: the saved choice, else the name the target uses.
    function newModsMap(src, tgt) {
      var skip = dbcmpSchemaNames(src, tgt);
      DBCMP_IGNORE_DBS.forEach(function (n) { skip[n] = true; });
      var dbs = dbcmpMap();
      Object.keys(src.modules).forEach(function (k) {
        if (tgt.modules[k]) return;
        dbcmpEachDbRef(src.modules[k].def, skip, function (db, obj) {
          var d = dbcmpLower(db);
          var row = dbs[d] = dbs[d] || { name: db, count: 0, objs: dbcmpMap() };
          row.count++;
          row.objs[dbcmpLower(obj)] = true;
        });
      });
      var saved = loadSavedMap();
      var map = dbcmpMap();
      var notes = [];
      dbcmpSuggestDbMap(dbs, tgt).forEach(function (r) {
        var sv = Object.prototype.hasOwnProperty.call(saved, r.key) ? saved[r.key] : null;
        var v = (typeof sv === 'string' ? sv : r.suggest).trim();
        if (v && validDbName(v) && dbcmpLower(v) !== r.key) {
          map[r.key] = v;
          notes.push(r.name + ' → ' + v);
        } else {
          notes.push(r.name + ' (ไม่เปลี่ยน)');
        }
      });
      return { map: map, notes: notes };
    }

    function render(items, dbNotes) {
      scripts = { tables: [], tableFks: [], cols: [], newmods: [] };
      $tables.empty();
      $cols.empty();
      $newMods.empty();
      // New objects keep the order of the source script, which SSMS sorts by dependency.
      var order = dbcmpMap();
      if (last) Object.keys(last.src.modules).forEach(function (k, i) { order[k] = i; });
      // New table types go first: a new procedure that takes one cannot be created without it.
      tableRows = [];
      colRows = [];
      newmodRows = [];
      function addNewMod(it, create) {
        var name = it.schema + '.' + it.name;
        var key = it.kind + ':' + it.key;
        var mr = { key: key, sql: create, $check: makeCheck(!skipped.newmods[key], 'เลือก ' + name) };
        mr.$head = $('<span>').addClass('flex flex-1 min-w-0 items-center justify-between gap-3').append(
          $('<span>').addClass('font-mono font-semibold text-good break-all').text(name),
          $('<span>').addClass('flex-none text-inksoft').text(it.typeLabel)
        );
        mr.$check.on('change', function () {
          if (this.checked) delete skipped.newmods[key]; else skipped.newmods[key] = true;
          syncScripts();
        });
        newmodRows.push(mr);
        $newMods.append(makeEntry(mr.$head, create, mr.$check));
      }
      // Scripts are taken from the source file as they are; generated only for query extracts.
      items.forEach(function (it) {
        if (it.kind !== 'tabletype' || it.status !== 'add') return;
        addNewMod(it, typeof it.src.script === 'string' ? it.src.script : dbcmpTypeCreate(it.src, OPTS) + '\nGO\n');
      });
      items.filter(function (it) { return it.kind === 'module' && it.status === 'add'; })
        .sort(function (a, b) { return order[a.key] - order[b.key]; })
        .forEach(function (it) { addNewMod(it, it.script !== null ? it.script : it.def + '\nGO\n'); });
      if (!newmodRows.length) $newMods.append($('<div>').addClass('px-4 py-2.5 text-inkfaint').text('ไม่มี View / Procedure / Function ใหม่'));
      else if (dbNotes.length) $newMods.prepend($('<div>').addClass('px-4 py-2 border-b border-line text-[11.5px] text-inksoft break-all').text('ชื่อ DB: ' + dbNotes.join(' · ')));
      var SIGN_CLS = { '+': 'text-good', '~': 'text-accentdeep', '-': 'text-bad' };
      // Card 2 row: one tickable line per change; the script is built from the ticked ones.
      function addPlanRow(it, plan) {
        var name = it.schema + '.' + it.name;
        var defaults = dbcmpMap();
        function fullKey(k) { return it.kind + ':' + it.key + '|' + k; }
        function isOn(k) {
          var v = skipped.cols[fullKey(k)];
          return v === undefined ? !!defaults[fullKey(k)] : !v;
        }
        plan.entries.forEach(function (e) { defaults[fullKey(e.key)] = e.on; });
        var cr = { cols: [], $check: makeCheck(true, 'เลือกทั้งหมดของ ' + name) };
        // syncScripts asks every row on each tick, so the script is rebuilt only when this row's ticks change.
        cr.script = function () {
          var sig = plan.entries.map(function (e) { return isOn(e.key) ? '1' : '0'; }).join('');
          if (sig !== cr.sig) { cr.sig = sig; cr.sql = dbcmpPlanScript(plan, isOn); }
          return cr.sql;
        };
        var counts = { '+': 0, '~': 0, '-': 0 };
        plan.entries.forEach(function (e) { counts[e.sign]++; });
        var summary = [];
        if (counts['+']) summary.push('เพิ่ม ' + counts['+']);
        if (counts['~']) summary.push('แก้ไข ' + counts['~']);
        if (counts['-']) summary.push('ลบ ' + counts['-']);
        cr.$head = $('<span>').addClass('flex flex-1 min-w-0 items-center justify-between gap-3').append(
          $('<span>').addClass('font-mono font-semibold text-ink break-all').text(name),
          $('<span>').addClass('flex-none text-inksoft').text(it.kind === 'sequence' ? 'Sequence' : summary.join(' · '))
        );
        var entry = makeEntry(cr.$head, cr.script, cr.$check);
        cr.$pre = entry[1];
        $cols.append(entry);
        var $ul = $('<ul>').addClass('m-0 list-none px-4 py-1.5 pl-[42px] border-b border-line font-mono text-[11.5px] leading-relaxed');
        plan.entries.forEach(function (e) {
          var c = { key: fullKey(e.key), on: function () { return isOn(e.key); } };
          c.$check = makeCheck(c.on(), 'เลือก ' + name + ' ' + e.name);
          c.$li = $('<li>').addClass('flex items-start gap-2 break-all').append(c.$check.addClass('mt-0.5'), $('<span>').addClass('min-w-0').append(
            $('<span>').addClass('font-semibold ' + SIGN_CLS[e.sign]).text(e.sign + ' ' + e.name + ' '),
            $('<span>').addClass('text-inksoft').text(e.desc)
          ));
          c.$check.on('change', function () {
            skipped.cols[c.key] = !this.checked;
            syncScripts();
          });
          cr.cols.push(c);
          $ul.append(c.$li);
        });
        (plan.warnings || []).forEach(function (w) { $ul.append($('<li>').addClass('text-bad break-all').text('! ' + w)); });
        // The table box drives all of its changes.
        cr.$check.on('change', function () {
          var checked = this.checked;
          cr.cols.forEach(function (c) { skipped.cols[c.key] = !checked; });
          syncScripts();
        });
        colRows.push(cr);
        $cols.append($ul);
      }
      items.forEach(function (it) {
        if (it.kind !== 'table' && it.kind !== 'sequence') return;
        var name = it.schema + '.' + it.name;
        if (it.status === 'add') {
          // Sequences sort first, so a new table whose default uses one comes after it.
          var isSeq = it.kind === 'sequence';
          var parts = isSeq ? { create: dbcmpSeqCreate(it.src) + '\nGO\n', fks: '' } : dbcmpTableScript(it.src, OPTS);
          var key = it.kind + ':' + it.key;
          var tr = { key: key, sql: parts.create, fk: parts.fks, $check: makeCheck(!skipped.tables[key], 'เลือก ' + name) };
          tr.$head = $('<span>').addClass('flex flex-1 min-w-0 items-center justify-between gap-3').append(
            $('<span>').addClass('font-mono font-semibold text-good break-all').text(name),
            $('<span>').addClass('flex-none text-inksoft').text(isSeq ? 'Sequence' : it.src.columns.length + ' คอลัมน์')
          );
          tr.$check.on('change', function () {
            if (this.checked) delete skipped.tables[key]; else skipped.tables[key] = true;
            syncScripts();
          });
          tableRows.push(tr);
          $tables.append(makeEntry(tr.$head, parts.create + parts.fks, tr.$check));
          return;
        }
        if (it.status !== 'change') return;
        if (it.kind === 'table') addPlanRow(it, it.plan);
        else if (it.plan.sql) {
          addPlanRow(it, {
            entries: [{ key: 'seq', sign: '~', name: 'Sequence', desc: it.details.join(' · '), on: true }],
            steps: [{ phase: 0, order: 0, sql: it.plan.sql, deps: ['seq'] }],
            warnings: []
          });
        }
      });
      if (!tableRows.length) $tables.append($('<div>').addClass('px-4 py-2.5 text-inkfaint').text('ไม่มีตารางใหม่'));
      if (!colRows.length) $cols.append($('<div>').addClass('px-4 py-2.5 text-inkfaint').text('ไม่มีการเปลี่ยนแปลงในตารางเดิม'));
      return syncScripts();
    }

    // Rebuilds the table/column scripts from the checkboxes; returns the selected column count.
    function syncScripts() {
      function boxState($box, n, total) {
        $box.prop({ checked: total > 0 && n === total, indeterminate: n > 0 && n < total });
      }
      function countText(n, total) { return n === total ? total.toLocaleString() : n.toLocaleString() + '/' + total.toLocaleString(); }
      scripts.tables = [];
      scripts.tableFks = [];
      tableRows.forEach(function (r) {
        var checked = r.$check.prop('checked');
        r.$head.toggleClass('opacity-50', !checked);
        if (!checked) return;
        scripts.tables.push(r.sql);
        if (r.fk) scripts.tableFks.push(r.fk);
      });
      scripts.newmods = [];
      newmodRows.forEach(function (r) {
        var checked = !skipped.newmods[r.key];
        r.$check.prop('checked', checked);
        r.$head.toggleClass('opacity-50', !checked);
        if (checked) scripts.newmods.push(r.sql);
      });
      boxState($('.dbcmp-check-all[data-kind="newmods"]'), scripts.newmods.length, newmodRows.length);
      $('#dbcmp-new-mods-count').text(countText(scripts.newmods.length, newmodRows.length));
      scripts.cols = [];
      var colCount = 0;
      var colTotal = 0;
      colRows.forEach(function (r) {
        var n = 0;
        r.cols.forEach(function (c) {
          var checked = c.on();
          c.$check.prop('checked', checked);
          c.$li.toggleClass('opacity-50', !checked);
          if (checked) n++;
        });
        boxState(r.$check, n, r.cols.length);
        r.$head.toggleClass('opacity-50', !n);
        var sql = r.script();
        if (!r.$pre.is('[hidden]')) r.$pre.text(sql);
        if (sql) scripts.cols.push(sql);
        colCount += n;
        colTotal += r.cols.length;
      });
      boxState($('.dbcmp-check-all[data-kind="tables"]'), scripts.tables.length, tableRows.length);
      boxState($('.dbcmp-check-all[data-kind="cols"]'), colCount, colTotal);
      $('#dbcmp-new-tables-count').text(countText(scripts.tables.length, tableRows.length));
      $('#dbcmp-new-cols-count').text(countText(colCount, colTotal));
      updateDownloadAll();
      return colCount;
    }
    $('.dbcmp-check-all').on('change', function () {
      var checked = this.checked;
      var kind = $(this).data('kind');
      if (kind === 'cols') {
        colRows.forEach(function (r) {
          r.cols.forEach(function (c) { skipped.cols[c.key] = !checked; });
        });
      } else if (kind === 'newmods') {
        newmodRows.forEach(function (r) { if (checked) delete skipped.newmods[r.key]; else skipped.newmods[r.key] = true; });
      } else {
        tableRows.forEach(function (r) {
          r.$check.prop('checked', checked);
          if (checked) delete skipped.tables[r.key]; else skipped.tables[r.key] = true;
        });
      }
      syncScripts();
    });

    function run() {
      var src = sides.source;
      var tgt = sides.target;
      if (!src || !tgt) { setStatus('เลือกไฟล์ทั้งต้นทางและปลายทางก่อน', 'bad'); return; }
      if (!src.db || !tgt.db) { setStatus(src.error || tgt.error ? 'ไฟล์ที่เลือกอ่านไม่ได้' : 'กำลังอ่านไฟล์ รอสักครู่', 'bad'); return; }
      last = { src: src.db, tgt: tgt.db };
      var dbMap = newModsMap(src.db, tgt.db);
      var items = dbcmpCompare(src.db, tgt.db, $.extend({}, OPTS, { dbMap: dbMap.map }));
      var colCount = render(items, dbMap.notes);
      renderWarnings(items);
      setStatus('ตาราง/Sequence ใหม่ ' + scripts.tables.length.toLocaleString() + ' · แก้ไขตารางเดิม ' + colCount.toLocaleString() + ' รายการ · View/SP ใหม่ ' + scripts.newmods.length.toLocaleString() + ' ตัว', 'good');
    }
    // Warnings of objects not listed in card 2 (table warnings are shown in their rows); drops are not scripted.
    function renderWarnings(items) {
      var list = [];
      items.forEach(function (it) {
        if (it.kind !== 'table' && it.status !== 'drop' && it.warnings) list = list.concat(it.warnings);
      });
      $warnings.empty().attr('hidden', !list.length);
      if (!list.length) return;
      $warnings.append($('<div>').addClass('font-bold text-bad mb-1').text('คำเตือน ' + list.length.toLocaleString() + ' รายการ (ไม่ได้อยู่ใน script ต้องตรวจ/ทำเอง)'));
      list.forEach(function (w) { $warnings.append($('<div>').addClass('break-all text-inksoft').text('! ' + w)); });
    }

    $('#btn-dbcmp-run').on('click', run);
    $('#btn-dbcmp-swap').on('click', function () {
      var tmp = sides.source;
      sides.source = sides.target;
      sides.target = tmp;
      renderSide('source');
      renderSide('target');
      refreshMods();
      if (last) run();
    });
    $('#btn-dbcmp-clear').on('click', function () {
      sides = { source: null, target: null };
      skipped = { tables: dbcmpMap(), cols: dbcmpMap(), newmods: dbcmpMap() };
      modFile = null;
      renderSide('source');
      renderSide('target');
      refreshMods();
      reset();
    });
    $('#btn-dbcmp-query-save').on('click', function () {
      deliverFiles([{ name: 'dbcompare_extract_schema.sql', blob: sqlBlob(DBCMP_EXTRACT_SQL + '\n') }], 'dbcompare_extract_schema')
        .catch(function (err) { setStatus(err && err.message ? err.message : 'บันทึกไฟล์ไม่สำเร็จ', 'bad'); });
    });
    $('.dbcmp-copy-all').on('click', function () { copyText(allScript(kindOf($(this))), $(this)); });
    $('.dbcmp-save-all').on('click', function () { saveFiles([kindOf($(this))], setStatus); });
    $('#btn-dbcmp-download-all').on('click', function () { saveFiles(['tables', 'cols', 'newmods', 'mods'], setStatus); });
    $('#btn-dbcmp-mods-save').on('click', function () {
      saveFiles(['mods'], function (msg, kind) {
        renderModSummary();
        $modSummary.append(line(kind === 'bad' ? 'text-bad' : 'text-good', msg));
      });
    });

    $('.dbcmp-open').on('click', function () {
      fileTarget = $(this).data('target') === 'target' ? 'target' : 'source';
      $fileInput.trigger('click');
    });
    $fileInput.on('change', function () {
      var file = $fileInput[0].files[0];
      var side = fileTarget;
      $fileInput.val('');
      if (!file || !side) return;
      if (file.size > DBCMP_MAX_FILE_BYTES) { setStatus('ไฟล์ใหญ่เกิน 50 MB', 'bad'); return; }
      var entry = { file: file.name, db: null, error: '' };
      sides[side] = entry;
      renderSide(side);
      reset();
      refreshMods();
      file.arrayBuffer().then(function (buf) {
        // Let "reading" paint before a large script is parsed.
        setTimeout(function () {
          try { entry.db = dbcmpParse(dbcmpDecode(buf), file.name.replace(/\.[^.]+$/, '')); } catch (e) { entry.error = e.message; }
          if (sides.source === entry) renderSide('source');
          if (sides.target === entry) renderSide('target');
          // Card 4 converts the source scripts and checks them against the target.
          if (sides.source === entry || sides.target === entry) refreshMods();
        }, 30);
      }).catch(function () {
        entry.error = 'อ่านไฟล์ไม่สำเร็จ';
        if (sides.source === entry) renderSide('source');
        if (sides.target === entry) renderSide('target');
        if (sides.source === entry) refreshMods();
      });
    });
    reset();
    renderModSummary();
  }

  // ---------- Brick breaker game (views/brick-breaker.html) ----------
  function initBrickBreakerView() {
    var canvas = document.getElementById('bb-canvas');
    if (!canvas || !canvas.getContext) return;

    // Fixed logical board; CSS scales the canvas to fit.
    var W = 360, H = 600;
    var COLS = 40, ROWS = 38, CELL = 9, TOP = 18;
    var PAD_W = 64, PAD_H = 6, PAD_Y = 556, PAD_SPEED = 420;
    var BALL_R = 2.5, BALL_SPEED = 330, MAX_BALLS = 800;
    var DROP_R = 10, DROP_SPEED = 140;
    var SUBSTEPS = 3; // keeps per-step travel below one cell
    var LIVES = 3;
    var BEST_KEY = 'toolbox.brickBreakerBest';
    var BRICK = 1, BRICK_SPLIT = 2, BRICK_ADD = 3, BRICK_WIDE = 4, BRICK_FIRE = 5, BRICK_LIFE = 6, BRICK_BOMB = 7;
    var BRICK_GUARD = 9, BRICK_SLOW = 10, BRICK_MAGNET = 11, BRICK_LASER = 12, BRICK_MEGA = 13, BRICK_WARP = 14;
    // Drop colors; item bricks themselves are painted like plain bricks.
    var COLORS = {
      1: '#e6c229', 2: '#22d3ee', 3: '#fb923c', 4: '#4ade80', 5: '#f43f5e', 6: '#f472b6', 7: '#a78bfa', 9: '#3b82f6', 10: '#e2e8f0',
      11: '#fde047', 12: '#ef4444', 13: '#14b8a6', 14: '#fbbf24'
    };
    // Emoji drawn inside each drop so its effect reads at a glance.
    var ICONS = {
      2: '✨', 3: '➕', 4: '↔️', 5: '🔥', 6: '❤️', 9: '🛡️', 10: '🐢',
      11: '🧲', 12: '⚡', 13: '💥', 14: '🚀'
    };
    var ICON_FONT = '13px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
    var GOOD_DROPS = [BRICK_SPLIT, BRICK_ADD, BRICK_WIDE, BRICK_FIRE, BRICK_GUARD, BRICK_SLOW, BRICK_MAGNET, BRICK_LASER, BRICK_MEGA];
    // Brick shade by hits left (index = hp).
    var HP_COLORS = [null, COLORS[BRICK], '#d9822b', '#b4532a'];
    // Cumulative spawn odds per brick; anything above the last is a plain brick.
    var SPAWN = [
      [0.012, BRICK_SPLIT], [0.03, BRICK_ADD], [0.036, BRICK_WIDE], [0.04, BRICK_FIRE], [0.042, BRICK_LIFE], [0.052, BRICK_BOMB],
      [0.057, BRICK_GUARD], [0.062, BRICK_SLOW], [0.067, BRICK_MAGNET], [0.072, BRICK_LASER], [0.076, BRICK_MEGA], [0.0775, BRICK_WARP]
    ];
    var WIDE_W = 112, WIDE_TIME = 12, FIRE_TIME = 6, BOMB_RADIUS = 3;
    var GUARD_Y = 590, GUARD_H = 3, GUARD_TIME = 10, GUARD_MAX = 20;
    var SLOW_TIME = 8, SLOW_FACTOR = 0.6;
    var MAGNET_TIME = 10, MAGNET_HOLD = 2.5; // stuck balls auto-launch after MAGNET_HOLD
    var LASER_TIME = 8, LASER_RATE = 0.3, LASER_SPEED = 600;
    var MEGA_TIME = 6, MEGA_R = 4;
    // Speed cap keeps per-substep travel below one cell at the 1/30s frame clamp.
    var MAX_BALL_SPEED = 540;
    var COMBO_STEP = 25, COMBO_MAX = 5; // multiplier +1 per COMBO_STEP hits without touching the paddle
    // Every 10th level is a boss that moves sideways.
    var BOSS_EVERY = 10, BOSS_W = 96, BOSS_H = 30, BOSS_Y = TOP + 13 * CELL, BOSS_GIFT_EVERY = 40;
    var MIN_BREAKABLE = 120;
    // Unbreakable; not counted toward clearing a level.
    var STEEL = 8;
    COLORS[STEEL] = '#71717a';
    // Steel patterns for the left half (c < COLS / 2); the right half mirrors it.
    // rows = brick rows in use, lv = zero-based level.
    var PATTERNS = [
      { name: 'เสาเหล็ก', steel: function (c, r, rows, lv) {
        var gap = Math.max(5, 10 - Math.floor(lv / 4));
        // Pillars break every 10 rows so no column is sealed off.
        return c % gap === Math.floor(gap / 2) && r >= 2 && r < rows - 3 && r % 10 < 8;
      } },
      { name: 'ชั้นซิกแซก', steel: function (c, r, rows, lv) {
        var gap = Math.max(5, 9 - Math.floor(lv / 5));
        if (r % gap !== gap - 1 || r >= rows - 3) return false;
        // Shelves alternate center / edge openings so balls must zigzag up.
        return Math.floor(r / gap) % 2 === 0 ? c < COLS / 2 - 3 : c > 2;
      } },
      { name: 'กล่องเหล็ก', steel: function (c, r, rows) {
        if (r >= rows - 2) return false;
        var bx = c % 10, by = r % 9;
        var edge = bx === 0 || bx === 9 || by === 0 || by === 8;
        var door = (by === 0 || by === 8) && (bx === 4 || bx === 5);
        return edge && !door;
      } },
      { name: 'ตาข่ายเหล็ก', steel: function (c, r, rows) {
        return r % 6 === 3 && c % 6 < 3 && r < rows - 3;
      } }
    ];

    // Backing store above devicePixelRatio since CSS scales the board well past 360x600.
    var dpr = Math.min((window.devicePixelRatio || 1) * 1.75, 3.5);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Bricks are painted once on a layer and erased cell by cell.
    var layer = document.createElement('canvas');
    layer.width = W * dpr;
    layer.height = H * dpr;
    var lctx = layer.getContext('2d');
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var $stage = $('#bb-stage');
    var $overlay = $('#bb-overlay');
    var $overlayTitle = $('#bb-overlay-title');
    var $overlaySub = $('#bb-overlay-sub');
    var $start = $('#bb-btn-start');
    var $hud = { level: $('#bb-level'), score: $('#bb-score'), lives: $('#bb-lives'), best: $('#bb-best') };
    var hudShown = {};

    var grid = new Uint8Array(COLS * ROWS);
    var hp = new Uint8Array(COLS * ROWS); // hits left per brick
    var levelName = '';
    var ballSpeed = BALL_SPEED;
    var balls = [];
    var drops = [];
    var blasts = []; // short-lived bomb rings
    var BLAST_TIME = 0.3;
    var remaining = 0;
    var score = 0;
    var lives = LIVES;
    var level = 0;
    var best = parseInt(storeGet(BEST_KEY), 10) || 0;
    var padX = (W - PAD_W) / 2;
    var padW = PAD_W;
    var wideT = 0; // seconds left on the wide paddle
    var fireT = 0; // seconds left on piercing balls
    var guardT = 0; // seconds left on the safety barrier
    var slowT = 0; // seconds left on slowed balls
    var magnetT = 0, laserT = 0, laserCd = 0, megaT = 0;
    var shots = []; // laser bolts
    var combo = 0;
    var moving = []; // { r, dir } rows that slide sideways
    var moveStep = 0, moveT = 0;
    var boss = null;
    var keys = { left: false, right: false };
    var state = 'ready'; // ready | playing | paused | over
    var running = false;
    var lastTs = 0;

    function isLocked() { return document.pointerLockElement === canvas; }
    // Pointer lock keeps the cursor hidden and captured past the board edges.
    function lockPointer() {
      if (!canvas.requestPointerLock || isLocked()) return;
      try {
        var p = canvas.requestPointerLock();
        if (p && p.catch) p.catch(function () { /* falls back to unlocked tracking */ });
      } catch (e) { /* falls back to unlocked tracking */ }
    }

    function setHud(key, value) {
      if (hudShown[key] === value) return;
      hudShown[key] = value;
      $hud[key].text(value);
    }
    function renderHud() {
      setHud('level', level + 1);
      setHud('score', score);
      setHud('lives', lives);
      setHud('best', best);
    }
    function showOverlay(title, sub, btn) {
      $overlayTitle.text(title);
      $overlaySub.text(sub);
      $start.text(btn);
      $overlay.show();
      $stage.css('cursor', '');
      if (isLocked()) document.exitPointerLock();
    }

    function paintCell(c, r) {
      var i = r * COLS + c;
      var x = c * CELL, y = TOP + r * CELL;
      lctx.clearRect(x, y, CELL, CELL);
      if (!grid[i]) return;
      lctx.fillStyle = grid[i] === STEEL ? COLORS[STEEL] : HP_COLORS[hp[i]];
      lctx.fillRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
      if (grid[i] === STEEL) {
        lctx.fillStyle = '#a1a1aa';
        lctx.fillRect(x + 0.5, y + 0.5, CELL - 1, 2);
      } else if (hp[i] > 1) {
        lctx.fillStyle = 'rgba(255,255,255,.3)';
        lctx.fillRect(x + 0.5, y + 0.5, CELL - 1, 1.5);
      }
    }

    // Marks bricks the ball can reach: 4-connected non-steel paths from the open
    // area below the grid, plus the open strip above row 0. Unreachable bricks are
    // removed so every level stays clearable. Returns the breakable count left.
    function pruneUnreachable() {
      var seen = new Uint8Array(COLS * ROWS);
      var queue = [];
      var topLinked = false;
      var c, r, i, count = 0;
      function visit(cc, rr) {
        if (cc < 0 || cc >= COLS || rr < 0 || rr >= ROWS) return;
        var j = rr * COLS + cc;
        if (seen[j] || grid[j] === STEEL) return;
        seen[j] = 1;
        queue.push(j);
      }
      for (c = 0; c < COLS; c++) visit(c, ROWS - 1);
      while (queue.length) {
        i = queue.pop();
        c = i % COLS;
        r = (i - c) / COLS;
        if (r === 0 && !topLinked) {
          topLinked = true;
          for (var t = 0; t < COLS; t++) visit(t, 0);
        }
        visit(c - 1, r); visit(c + 1, r); visit(c, r - 1); visit(c, r + 1);
      }
      for (i = 0; i < grid.length; i++) {
        if (!grid[i] || grid[i] === STEEL) continue;
        if (seen[i]) count++; else grid[i] = 0;
      }
      return count;
    }

    // Procedural level: more brick rows, multi-hit bricks and steel as lv grows.
    function buildLevel(n) {
      var isBoss = n % BOSS_EVERY === BOSS_EVERY - 1;
      // Boss levels keep a short brick ceiling above the boss lane.
      var rows = isBoss ? 10 : Math.min(ROWS, 16 + n * 2);
      var pattern = n > 0 && !isBoss ? PATTERNS[(n - 1) % PATTERNS.length] : null;
      var scatter = Math.min(0.12, Math.max(0, n - 3) * 0.008);
      var p2 = Math.min(0.45, n * 0.05);
      var p3 = n >= 5 ? Math.min(0.3, (n - 4) * 0.03) : 0;
      var half = COLS / 2;
      var c, r, i, k;
      levelName = isBoss ? 'บอส' : pattern ? pattern.name : 'อุ่นเครื่อง';
      boss = isBoss ? { x: (W - BOSS_W) / 2, vx: 50 + n * 2, hp: 200 + n * 20, max: 200 + n * 20, hitT: 0 } : null;
      ballSpeed = Math.min(MAX_BALL_SPEED, BALL_SPEED + n * 12);
      for (var attempt = 0; attempt < 6; attempt++) {
        // Last attempt drops all steel as a guaranteed fallback.
        var useSteel = attempt < 5;
        grid.fill(0);
        for (r = 0; r < rows; r++) {
          for (c = 0; c < half; c++) {
            var steel = useSteel && pattern && (pattern.steel(c, r, rows, n) || (r < rows - 2 && Math.random() < scatter));
            grid[r * COLS + c] = grid[r * COLS + (COLS - 1 - c)] = steel ? STEEL : BRICK;
          }
        }
        remaining = pruneUnreachable();
        if (remaining >= MIN_BREAKABLE || !useSteel) break;
      }
      lctx.clearRect(0, 0, W, H);
      for (r = 0; r < ROWS; r++) {
        for (c = 0; c < COLS; c++) {
          i = r * COLS + c;
          hp[i] = 0;
          if (grid[i] === BRICK) {
            var roll = Math.random();
            for (k = 0; k < SPAWN.length; k++) {
              if (roll < SPAWN[k][0]) { grid[i] = SPAWN[k][1]; break; }
            }
            roll = Math.random();
            hp[i] = roll < p3 ? 3 : roll < p3 + p2 ? 2 : 1;
          }
          paintCell(c, r);
        }
      }
      // Sliding rows: only steel-free rows, so reachability never changes.
      moving = [];
      moveT = 0;
      moveStep = Math.max(0.15, 0.6 - n * 0.015);
      var slides = n >= 4 && !isBoss ? Math.min(6, Math.floor((n - 2) / 2)) : 0;
      for (r = 1; r < rows - 2 && moving.length < slides; r += 4) {
        var ok = true;
        for (c = 0; c < COLS; c++) if (grid[r * COLS + c] === STEEL) { ok = false; break; }
        if (ok) moving.push({ r: r, dir: moving.length % 2 ? -1 : 1 });
      }
    }

    // Rotates one row by a single cell, wrapping at the edges.
    function shiftRow(r, dir) {
      var base = r * COLS, c, g, p;
      if (dir > 0) {
        g = grid[base + COLS - 1]; p = hp[base + COLS - 1];
        for (c = COLS - 1; c > 0; c--) { grid[base + c] = grid[base + c - 1]; hp[base + c] = hp[base + c - 1]; }
        grid[base] = g; hp[base] = p;
      } else {
        g = grid[base]; p = hp[base];
        for (c = 0; c < COLS - 1; c++) { grid[base + c] = grid[base + c + 1]; hp[base + c] = hp[base + c + 1]; }
        grid[base + COLS - 1] = g; hp[base + COLS - 1] = p;
      }
      for (c = 0; c < COLS; c++) paintCell(c, r);
    }

    function comboMult() { return Math.min(COMBO_MAX, 1 + Math.floor(combo / COMBO_STEP)); }
    function randomOf(list) { return list[Math.floor(Math.random() * list.length)]; }

    function inBoss(x, y) {
      return boss && boss.hp > 0 && x >= boss.x && x <= boss.x + BOSS_W && y >= BOSS_Y && y <= BOSS_Y + BOSS_H;
    }
    function damageBoss() {
      if (!boss || boss.hp <= 0) return;
      boss.hp--;
      boss.hitT = 0.08;
      score += comboMult();
      combo++;
      if (boss.hp > 0 && boss.hp % BOSS_GIFT_EVERY === 0) {
        drops.push({ x: boss.x + BOSS_W / 2, y: BOSS_Y + BOSS_H, kind: randomOf(GOOD_DROPS) });
      }
    }
    function updateBoss(dt) {
      if (!boss || boss.hp <= 0) return;
      boss.x += boss.vx * dt;
      if (boss.x < 0) { boss.x = 0; boss.vx = Math.abs(boss.vx); }
      else if (boss.x > W - BOSS_W) { boss.x = W - BOSS_W; boss.vx = -Math.abs(boss.vx); }
      if (boss.hitT > 0) boss.hitT -= dt;
    }

    function addBall(x, y, ang) {
      if (balls.length >= MAX_BALLS) return;
      var vx = ballSpeed * Math.sin(ang);
      var vy = -ballSpeed * Math.cos(ang);
      // Avoid near-horizontal paths that never come back down.
      var minVy = ballSpeed * 0.25;
      if (Math.abs(vy) < minVy) {
        vy = vy < 0 ? -minVy : minVy;
        vx = (vx < 0 ? -1 : 1) * Math.sqrt(ballSpeed * ballSpeed - vy * vy);
      }
      balls.push({ x: x, y: y, vx: vx, vy: vy, stuck: false, off: 0, stickT: 0 });
    }
    // Paddle bounce: angle follows where the ball sits on the paddle.
    function launchBall(b) {
      var ang = launchAngle(b);
      b.vx = ballSpeed * Math.sin(ang);
      b.vy = -ballSpeed * Math.cos(ang);
      b.y = PAD_Y - BALL_R;
      b.stuck = false;
    }
    // Stuck (magnet) balls aim by where the paddle sits on the board so the player
    // can steer the shot; otherwise the angle follows the hit point on the paddle.
    function launchAngle(b) {
      var t = b.stuck ? (padX + padW / 2) / W * 2 - 1 : (b.x - (padX + padW / 2)) / (padW / 2);
      return Math.max(-1, Math.min(1, t)) * (Math.PI / 3);
    }
    function releaseAll() {
      for (var i = 0; i < balls.length; i++) if (balls[i].stuck) launchBall(balls[i]);
    }
    // Resizes around the paddle center.
    function setPadWidth(w) {
      var cx = padX + padW / 2;
      padW = w;
      padX = Math.max(0, Math.min(W - padW, cx - padW / 2));
    }
    function serve() {
      balls.length = 0;
      drops.length = 0;
      blasts.length = 0;
      wideT = 0;
      fireT = 0;
      guardT = 0;
      slowT = 0;
      magnetT = laserT = laserCd = megaT = 0;
      shots.length = 0;
      combo = 0;
      setPadWidth(PAD_W);
      addBall(padX + padW / 2, PAD_Y - BALL_R, 0);
    }
    function applyDrop(kind) {
      if (kind === BRICK_GUARD) {
        guardT = Math.min(GUARD_MAX, guardT + GUARD_TIME);
      } else if (kind === BRICK_SLOW) {
        slowT = SLOW_TIME;
      } else if (kind === BRICK_MAGNET) {
        magnetT = MAGNET_TIME;
      } else if (kind === BRICK_LASER) {
        laserT = LASER_TIME;
      } else if (kind === BRICK_MEGA) {
        megaT = MEGA_TIME;
      } else if (kind === BRICK_WARP) {
        // Clears the level; leftover bricks still score.
        score += remaining;
        remaining = 0;
        if (boss) boss.hp = 0;
      } else if (kind === BRICK_WIDE) {
        wideT = WIDE_TIME;
        setPadWidth(WIDE_W);
      } else if (kind === BRICK_FIRE) {
        fireT = FIRE_TIME;
      } else if (kind === BRICK_LIFE) {
        lives++;
      } else if (kind === BRICK_SPLIT) {
        for (var i = 0, n = balls.length; i < n; i++) {
          var b = balls[i];
          var ang = Math.atan2(b.vx, -b.vy);
          addBall(b.x, b.y, ang + 0.25 + Math.random() * 0.3);
          addBall(b.x, b.y, ang - 0.25 - Math.random() * 0.3);
        }
      } else {
        var cx = padX + padW / 2;
        addBall(cx, PAD_Y - BALL_R, -0.4);
        addBall(cx, PAD_Y - BALL_R, 0);
        addBall(cx, PAD_Y - BALL_R, 0.4);
      }
    }

    // Returns 0 for no hit, 1 for a hit or broken brick, 2 for steel.
    // force skips remaining hits (fire balls, bomb blasts).
    function breakCell(c, r, force) {
      if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return 0;
      var i = r * COLS + c;
      var kind = grid[i];
      if (!kind) return 0;
      if (kind === STEEL) return 2;
      score += comboMult();
      combo++;
      if (!force && hp[i] > 1) {
        hp[i]--;
        paintCell(c, r);
        return 1;
      }
      // Cleared before the blast so chained bombs cannot recurse back here.
      grid[i] = 0;
      hp[i] = 0;
      lctx.clearRect(c * CELL, TOP + r * CELL, CELL, CELL);
      remaining--;
      if (kind === BRICK_BOMB) {
        for (var dr = -BOMB_RADIUS; dr <= BOMB_RADIUS; dr++) {
          for (var dc = -BOMB_RADIUS; dc <= BOMB_RADIUS; dc++) {
            if (dr * dr + dc * dc <= BOMB_RADIUS * BOMB_RADIUS) breakCell(c + dc, r + dr, true);
          }
        }
        blasts.push({ x: c * CELL + CELL / 2, y: TOP + r * CELL + CELL / 2, t: 0 });
      } else if (kind !== BRICK) {
        drops.push({ x: c * CELL + CELL / 2, y: TOP + r * CELL + CELL / 2, kind: kind });
      }
      return 1;
    }
    function hitBrick(x, y, force) {
      var c = Math.floor(x / CELL), r = Math.floor((y - TOP) / CELL);
      var res = breakCell(c, r, force);
      // Mega balls also smash the 8 surrounding cells.
      if (res === 1 && megaT > 0) {
        for (var dr = -1; dr <= 1; dr++) {
          for (var dc = -1; dc <= 1; dc++) if (dr || dc) breakCell(c + dc, r + dr, force);
        }
      }
      return res;
    }

    function step(h) {
      var i;
      var pierce = fireT > 0;
      var hit;
      var bh = slowT > 0 ? h * SLOW_FACTOR : h; // ball time step
      for (i = balls.length - 1; i >= 0; i--) {
        var b = balls[i];
        if (b.stuck) {
          b.x = padX + Math.max(0, Math.min(padW, b.off));
          b.y = PAD_Y - BALL_R;
          b.stickT -= h;
          if (b.stickT <= 0 || magnetT <= 0) launchBall(b);
          continue;
        }
        b.x += b.vx * bh;
        if (b.x < BALL_R) { b.x = BALL_R; b.vx = -b.vx; }
        else if (b.x > W - BALL_R) { b.x = W - BALL_R; b.vx = -b.vx; }
        // Fire balls pass through bricks but still bounce off steel.
        else if ((hit = hitBrick(b.x, b.y, pierce)) && (hit === 2 || !pierce)) { b.vx = -b.vx; b.x += b.vx * bh; }
        else if (inBoss(b.x, b.y)) {
          // Eject to the nearer side; the boss itself may have moved into the ball.
          damageBoss();
          if (b.x < boss.x + BOSS_W / 2) { b.vx = -Math.abs(b.vx); b.x = boss.x - BALL_R; }
          else { b.vx = Math.abs(b.vx); b.x = boss.x + BOSS_W + BALL_R; }
        }
        b.y += b.vy * bh;
        if (b.y < BALL_R) { b.y = BALL_R; b.vy = -b.vy; }
        else if ((hit = hitBrick(b.x, b.y, pierce))) { if (hit === 2 || !pierce) { b.vy = -b.vy; b.y += b.vy * bh; } }
        else if (inBoss(b.x, b.y)) {
          damageBoss();
          if (b.vy > 0) { b.vy = -b.vy; b.y = BOSS_Y - BALL_R; }
          else { b.vy = -b.vy; b.y = BOSS_Y + BOSS_H + BALL_R; }
        }
        else if (b.vy > 0 && b.y + BALL_R >= PAD_Y && b.y - BALL_R <= PAD_Y + PAD_H && b.x >= padX - BALL_R && b.x <= padX + padW + BALL_R) {
          combo = 0;
          if (magnetT > 0) {
            b.stuck = true;
            b.off = b.x - padX;
            b.stickT = MAGNET_HOLD;
            b.y = PAD_Y - BALL_R;
          } else {
            launchBall(b);
          }
        } else if (guardT > 0 && b.vy > 0 && b.y + BALL_R >= GUARD_Y) {
          b.vy = -b.vy;
          b.y = GUARD_Y - BALL_R;
        } else if (b.y > H + BALL_R) {
          balls[i] = balls[balls.length - 1];
          balls.pop();
        }
      }
      for (i = drops.length - 1; i >= 0; i--) {
        var d = drops[i];
        d.y += DROP_SPEED * h;
        var caught = d.y + DROP_R >= PAD_Y && d.y - DROP_R <= PAD_Y + PAD_H && d.x >= padX - DROP_R && d.x <= padX + padW + DROP_R;
        if (caught || d.y > H + DROP_R) {
          drops[i] = drops[drops.length - 1];
          drops.pop();
          if (caught) applyDrop(d.kind);
        }
      }
      for (i = shots.length - 1; i >= 0; i--) {
        var s = shots[i];
        s.y -= LASER_SPEED * h;
        var gone = s.y < 0;
        if (!gone && inBoss(s.x, s.y)) { damageBoss(); gone = true; }
        else if (!gone && breakCell(Math.floor(s.x / CELL), Math.floor((s.y - TOP) / CELL), false)) gone = true;
        if (gone) {
          shots[i] = shots[shots.length - 1];
          shots.pop();
        }
      }
    }

    // True when a ball at (x, y) would bounce off a cell (fire balls only bounce off steel).
    function blocksAim(x, y) {
      var c = Math.floor(x / CELL), r = Math.floor((y - TOP) / CELL);
      if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return false;
      var kind = grid[r * COLS + c];
      return kind && (kind === STEEL || fireT <= 0);
    }
    // Magnet aim: traces the first stuck ball's launch path through a few bounces,
    // using the same axis-split collision as step().
    function drawAimGuide() {
      var b = null, i;
      for (i = 0; i < balls.length; i++) if (balls[i].stuck) { b = balls[i]; break; }
      if (!b) return;
      var ang = launchAngle(b);
      var vx = Math.sin(ang), vy = -Math.cos(ang);
      var x = b.x, y = b.y, bounces = 0, STEP = 3, MAX_BOUNCES = 3;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(253,224,71,.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (i = 0; i < 400 && bounces < MAX_BOUNCES; i++) {
        x += vx * STEP;
        if (x < BALL_R || x > W - BALL_R || blocksAim(x, y) || inBoss(x, y)) {
          x -= vx * STEP; vx = -vx; bounces++; ctx.lineTo(x, y);
        }
        y += vy * STEP;
        if (y < BALL_R || blocksAim(x, y) || inBoss(x, y)) {
          y -= vy * STEP; vy = -vy; bounces++; ctx.lineTo(x, y);
        }
        if (y > PAD_Y) break;
      }
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
    }

    function draw() {
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(layer, 0, 0, W, H);
      var i;
      ctx.font = ICON_FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 1.5;
      for (i = 0; i < drops.length; i++) {
        var dk = drops[i].kind;
        ctx.fillStyle = COLORS[dk];
        ctx.beginPath();
        ctx.arc(drops[i].x, drops[i].y, DROP_R, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.85)';
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(ICONS[dk] || '', drops[i].x, drops[i].y + 1);
      }
      if (boss && boss.hp > 0) {
        ctx.fillStyle = boss.hitT > 0 ? '#ffffff' : '#7c3aed';
        ctx.fillRect(boss.x, BOSS_Y, BOSS_W, BOSS_H);
        ctx.fillStyle = '#18181b';
        ctx.fillRect(boss.x + 24, BOSS_Y + 9, 10, 8);
        ctx.fillRect(boss.x + BOSS_W - 34, BOSS_Y + 9, 10, 8);
        ctx.fillStyle = 'rgba(0,0,0,.5)';
        ctx.fillRect(boss.x, BOSS_Y - 6, BOSS_W, 3);
        ctx.fillStyle = '#f43f5e';
        ctx.fillRect(boss.x, BOSS_Y - 6, BOSS_W * boss.hp / boss.max, 3);
      }
      ctx.fillStyle = COLORS[BRICK_LASER];
      for (i = 0; i < shots.length; i++) ctx.fillRect(shots[i].x - 0.75, shots[i].y - 5, 1.5, 5);
      for (i = 0; i < blasts.length; i++) {
        var k = blasts[i].t / BLAST_TIME;
        ctx.strokeStyle = 'rgba(167,139,250,' + (1 - k) + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(blasts[i].x, blasts[i].y, (0.3 + 0.7 * k) * BOMB_RADIUS * CELL, 0, Math.PI * 2);
        ctx.stroke();
      }
      var br = megaT > 0 ? MEGA_R : BALL_R; // visual only; hits stay cell based
      ctx.fillStyle = fireT > 0 ? COLORS[BRICK_FIRE] : megaT > 0 ? COLORS[BRICK_MEGA] : '#ffffff';
      ctx.beginPath();
      for (i = 0; i < balls.length; i++) {
        ctx.moveTo(balls[i].x + br, balls[i].y);
        ctx.arc(balls[i].x, balls[i].y, br, 0, Math.PI * 2);
      }
      ctx.fill();
      drawAimGuide();
      ctx.fillStyle = wideT > 0 ? COLORS[BRICK_WIDE] : '#f4743b';
      ctx.fillRect(padX, PAD_Y, padW, PAD_H);
      if (magnetT > 0) {
        ctx.fillStyle = COLORS[BRICK_MAGNET];
        ctx.fillRect(padX, PAD_Y, padW, 2);
      }
      if (laserT > 0) {
        ctx.fillStyle = COLORS[BRICK_LASER];
        ctx.fillRect(padX + 1.5, PAD_Y - 4, 3, 4);
        ctx.fillRect(padX + padW - 4.5, PAD_Y - 4, 3, 4);
      }
      if (combo >= 10) {
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffffff';
        ctx.fillText('COMBO ' + combo + ' x' + comboMult(), W - 6, 9);
      }
      // Barrier blinks during its last 2 seconds.
      if (guardT > 2 || (guardT > 0 && Math.floor(guardT * 8) % 2 === 0)) {
        ctx.fillStyle = COLORS[BRICK_GUARD];
        ctx.fillRect(0, GUARD_Y, W, GUARD_H);
      }
      renderHud();
    }

    function movePaddle(x) {
      padX = Math.max(0, Math.min(W - padW, x));
      // The served ball rides the paddle until launch.
      if (state === 'ready' && balls.length) balls[0].x = padX + padW / 2;
    }

    function saveBest() {
      if (score <= best) return;
      best = score;
      storeSet(BEST_KEY, String(best));
    }
    function newGame() {
      score = 0;
      lives = LIVES;
      padW = PAD_W;
      padX = (W - PAD_W) / 2;
      level = 0;
      buildLevel(level);
      serve();
      state = 'ready';
      showOverlay('ด่าน 1: ' + levelName, 'ทุบอิฐให้หมด ไอเทมซ่อนอยู่ในอิฐ อิฐสีเข้มต้องตีหลายครั้ง อิฐสีเทาทำลายไม่ได้ ทุก 10 ด่านมีบอส', 'เริ่มเกม');
      draw();
    }
    function pause() {
      if (state !== 'playing') return;
      state = 'paused';
      showOverlay('หยุดชั่วคราว', 'กด Space หรือปุ่มด้านล่างเพื่อเล่นต่อ', 'เล่นต่อ');
    }
    function play() {
      if (state === 'over') newGame();
      state = 'playing';
      $overlay.hide();
      // Cursor would cover the paddle while playing.
      $stage.css('cursor', 'none');
      lockPointer();
      if (running) return;
      running = true;
      lastTs = 0;
      requestAnimationFrame(frame);
    }

    function frame(ts) {
      // Leaving the view hides the canvas; stop instead of playing blind.
      if (canvas.offsetParent === null) pause();
      if (state !== 'playing') { running = false; draw(); return; }
      var dt = lastTs ? Math.min((ts - lastTs) / 1000, 1 / 30) : 0;
      lastTs = ts;
      if (keys.left !== keys.right) movePaddle(padX + (keys.left ? -1 : 1) * PAD_SPEED * dt);
      if (laserT > 0) {
        laserCd -= dt;
        if (laserCd <= 0) {
          laserCd = LASER_RATE;
          shots.push({ x: padX + 3, y: PAD_Y - 4 }, { x: padX + padW - 3, y: PAD_Y - 4 });
        }
      }
      updateBoss(dt);
      if (moving.length) {
        moveT += dt;
        while (moveT >= moveStep) {
          moveT -= moveStep;
          for (var m = 0; m < moving.length; m++) shiftRow(moving[m].r, moving[m].dir);
        }
      }
      for (var s = 0; s < SUBSTEPS; s++) step(dt / SUBSTEPS);
      if (fireT > 0) fireT -= dt;
      if (guardT > 0) guardT -= dt;
      if (slowT > 0) slowT -= dt;
      if (magnetT > 0) magnetT -= dt;
      if (laserT > 0) laserT -= dt;
      if (megaT > 0) megaT -= dt;
      if (wideT > 0) {
        wideT -= dt;
        if (wideT <= 0) setPadWidth(PAD_W);
      }
      for (var j = blasts.length - 1; j >= 0; j--) {
        blasts[j].t += dt;
        if (blasts[j].t >= BLAST_TIME) blasts.splice(j, 1);
      }
      // <= 0: a warp sets remaining to 0 mid-frame, and later substeps can still break bricks.
      if (boss ? boss.hp <= 0 : remaining <= 0) {
        if (boss) score += 50 + level * 5;
        saveBest();
        level++;
        buildLevel(level);
        serve();
        state = 'ready';
        showOverlay('ผ่านด่าน ' + level + '!', 'ด่าน ' + (level + 1) + ': ' + levelName, 'ด่านถัดไป');
      } else if (balls.length === 0) {
        lives--;
        if (lives <= 0) {
          state = 'over';
          saveBest();
          showOverlay('จบเกม', 'คะแนน ' + score, 'เล่นอีกครั้ง');
        } else {
          serve();
          state = 'ready';
          showOverlay('ลูกบอลหลุด', 'เหลืออีก ' + lives + ' ชีวิต', 'เล่นต่อ');
        }
      }
      draw();
      if (state === 'playing') requestAnimationFrame(frame); else running = false;
    }

    $start.on('click', play);
    $('#bb-btn-pause').on('click', function () {
      if (state === 'playing') pause(); else if (state === 'paused') play();
    });
    $('#bb-btn-restart').on('click', newGame);

    $(document).on('pointermove pointerdown', function (e) {
      if (canvas.offsetParent === null) return;
      // Paused / game over: the paddle stays put, only the cursor shows.
      if (state !== 'playing' && state !== 'ready') return;
      // While playing the paddle keeps following outside the board too.
      if (state !== 'playing' && !$stage[0].contains(e.target)) return;
      var rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      if (e.type === 'pointerdown' && state === 'playing') releaseAll();
      if (isLocked()) {
        if (e.type === 'pointermove') movePaddle(padX + (e.originalEvent.movementX || 0) / rect.width * W);
        return;
      }
      movePaddle((e.clientX - rect.left) / rect.width * W - padW / 2);
      if (state !== 'playing') draw();
    });
    // Esc releases the lock; pause so the ball is not left unattended.
    document.addEventListener('pointerlockchange', function () {
      if (!isLocked()) pause();
    });

    $(document).on('keydown keyup', function (e) {
      if (canvas.offsetParent === null) return;
      if ($(e.target).is('input, textarea, select, button, [contenteditable]')) return;
      var down = e.type === 'keydown';
      if (e.key === 'ArrowLeft') keys.left = down;
      else if (e.key === 'ArrowRight') keys.right = down;
      else if (e.key === 'ArrowUp') { if (down && state === 'playing') releaseAll(); }
      else if (e.key === ' ' || e.key === 'Spacebar') {
        if (down && !e.originalEvent.repeat) { if (state === 'playing') pause(); else play(); }
      } else return;
      e.preventDefault();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pause();
    });

    newGame();
  }

  // ---------- Spot the difference game (views/spot-difference.html) ----------
  function initSpotDifferenceView() {
    var canvasA = document.getElementById('sd-canvas-a');
    var canvasB = document.getElementById('sd-canvas-b');
    if (!canvasA || !canvasB || !canvasA.getContext) return;

    // Fixed logical board; CSS scales both canvases to fit.
    var W = 480, H = 360;
    var BEST_KEY = 'toolbox.spotDiffBest';
    var BEST_LEVEL_KEY = 'toolbox.spotDiffBestLevel';
    var START_HINTS = 2;
    var MISS_PENALTY = 5; // seconds lost per wrong click
    var START_EXTENDS = 1;
    var EXTEND_SEC = 15;
    var MISS_TIME = 0.7, HINT_TIME = 2.5;
    var SHAPES = ['circle', 'ring', 'rect', 'diamond', 'tri', 'star'];
    var DIFF_KINDS = ['color', 'light', 'size', 'rotate', 'move', 'shape', 'missing', 'extra'];
    var STICKERS = ['🍎', '🦋', '⭐', '🐞', '🌸', '🍄', '🎈', '🐦', '🍃', '🔑', '🧩', '🐟', '🍬', '💎'];
    var PHOTO_TIMEOUT = 8000;
    var photoFails = 0; // after repeated failures stay on the offline shape scenes
    var nextPhoto = null;
    var buildToken = 0;

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var ctxA = setupCanvas(canvasA);
    var ctxB = setupCanvas(canvasB);
    // Scenes are painted once per level; frames only add markers on top.
    var layerA = document.createElement('canvas');
    var layerB = document.createElement('canvas');
    var lctxA = setupCanvas(layerA);
    var lctxB = setupCanvas(layerB);

    var $stage = $('#sd-stage');
    var $overlay = $('#sd-overlay');
    var $overlayTitle = $('#sd-overlay-title');
    var $overlaySub = $('#sd-overlay-sub');
    var $start = $('#sd-btn-start');
    var $timebar = $('#sd-timebar');
    var $hud = { level: $('#sd-level'), score: $('#sd-score'), found: $('#sd-found'), time: $('#sd-time'), best: $('#sd-best'), hints: $('#sd-hints'), extends: $('#sd-extends') };
    var hudShown = {};

    var level = 1;
    var score = 0;
    var hints = START_HINTS;
    var extendsLeft = START_EXTENDS;
    var best = parseInt(storeGet(BEST_KEY), 10) || 0;
    var bestLevel = parseInt(storeGet(BEST_LEVEL_KEY), 10) || 0;
    var diffs = [];
    var misses = [];
    var hint = null;
    var cfg = null;
    var timeLeft = 0;
    var needBuild = true;
    var state = 'ready'; // loading | ready | playing | paused | cleared | over
    var running = false;
    var lastTs = 0;

    function setupCanvas(c) {
      c.width = W * dpr;
      c.height = H * dpr;
      var x = c.getContext('2d');
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
      return x;
    }
    function rand(a, b) { return a + Math.random() * (b - a); }
    function pick(list) { return list[Math.floor(Math.random() * list.length)]; }
    function shuffle(list) {
      for (var i = list.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var t = list[i]; list[i] = list[j]; list[j] = t;
      }
      return list;
    }

    // Difficulty curve: more clutter, more differences, subtler changes, less time.
    function levelConfig(lv) {
      return {
        shapes: Math.min(34 + lv * 6, 120),
        diffs: Math.min(4 + Math.floor((lv - 1) / 2), 10),
        time: Math.max(30, 70 - (lv - 1) * 3),
        sMin: Math.max(6, 11 - Math.floor(lv / 2)),
        sMax: Math.max(15, 32 - lv),
        hue: Math.max(14, 60 - lv * 4),
        light: Math.max(7, 24 - lv * 2),
        scale: Math.max(1.14, 1.45 - lv * 0.03),
        move: Math.max(5, 15 - lv),
        rot: Math.max(14, 45 - lv * 3),
        // Photo mode: patch radius, edit strength, minimum visible change.
        patch: Math.max(10, 32 - lv * 1.6),
        hueP: Math.max(25, 110 - lv * 9),
        lightP: Math.max(0.08, 0.26 - lv * 0.02),
        grayP: Math.max(0.4, 0.9 - lv * 0.05),
        minDiff: Math.max(6, 20 - lv * 1.2),
        maxDiff: Math.max(Math.max(6, 20 - lv * 1.2) + 5, 34 - lv * 2.2),
        decoys: Math.min(2 + lv * 2, 20),
        sticker: Math.max(11, 28 - lv * 1.5),
        kinds: photoKinds(lv)
      };
    }
    // Early levels only use edits that stand out; subtler ones unlock as levels rise.
    function photoKinds(lv) {
      var k = ['color', 'erase', 'erase', 'sticker', 'missing', 'swap', 'flip'];
      if (lv >= 3) k.push('rotate', 'light');
      if (lv >= 5) k.push('gray', 'zoom', 'light');
      if (lv >= 8) k.push('gray', 'zoom', 'color');
      return k;
    }

    // picsum.photos serves CORS-enabled photos, so the canvas stays readable for pixel edits.
    function loadPhoto(cb) {
      var img = new Image();
      var done = false;
      var timer = setTimeout(function () { finish(null); }, PHOTO_TIMEOUT);
      function finish(res) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cb(res);
      }
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = function () { finish(img); };
      img.onerror = function () { finish(null); };
      img.src = 'https://picsum.photos/seed/' + Math.random().toString(36).slice(2, 10) + '/' + Math.round(W * dpr) + '/' + Math.round(H * dpr);
    }
    function prefetchPhoto() {
      if (photoFails >= 2) return;
      var slot = { img: null, ready: false, cbs: [] };
      loadPhoto(function (img) {
        slot.img = img;
        slot.ready = true;
        slot.cbs.forEach(function (f) { f(img); });
      });
      nextPhoto = slot;
    }
    function takePhoto(cb) {
      if (photoFails >= 2) { cb(null); return; }
      if (!nextPhoto) prefetchPhoto();
      var slot = nextPhoto;
      nextPhoto = null;
      if (slot.ready) cb(slot.img); else slot.cbs.push(cb);
    }

    // Blends a feathered circular patch; returns the visible change so invisible edits can be rejected.
    // Score compares block-averaged colour, not raw pixels: shuffling uniform texture (dirt, grass) scores near zero.
    // alpha scales edit strength; shape wobbles the edge so the patch does not read as a disc.
    function patchPass(src, out, cx, cy, R, sampler, tone, write, alpha, shape) {
      var w = src.width, h = src.height, s = src.data, o = out.data;
      var x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(w - 1, Math.ceil(cx + R));
      var y0 = Math.max(0, Math.floor(cy - R)), y1 = Math.min(h - 1, Math.ceil(cy + R));
      var px = [0, 0, 0], v = { x: 0, y: 0 };
      var G = 4, cellSize = (2 * R) / G;
      var sumA = new Float64Array(G * G * 3), sumB = new Float64Array(G * G * 3), cw = new Float64Array(G * G);
      for (var y = y0; y <= y1; y++) {
        for (var x = x0; x <= x1; x++) {
          var dx = x - cx, dy = y - cy, dist = Math.sqrt(dx * dx + dy * dy);
          if (dist >= R) continue;
          var ang = Math.atan2(dy, dx);
          var edge = R * (0.72 + shape.a1 * Math.sin(3 * ang + shape.p1) + shape.a2 * Math.sin(5 * ang + shape.p2));
          if (dist >= edge) continue;
          var inner = edge * 0.4;
          var t = dist <= inner ? 1 : 1 - (dist - inner) / (edge - inner);
          t = t * t * (3 - 2 * t) * alpha;
          sampler(dx, dy, v);
          var sx = Math.min(w - 1, Math.max(0, Math.round(cx + v.x)));
          var sy = Math.min(h - 1, Math.max(0, Math.round(cy + v.y)));
          var si = (sy * w + sx) * 4, di = (y * w + x) * 4;
          px[0] = s[si]; px[1] = s[si + 1]; px[2] = s[si + 2];
          if (tone) tone(px);
          var r = s[di] + (px[0] - s[di]) * t;
          var g = s[di + 1] + (px[1] - s[di + 1]) * t;
          var b = s[di + 2] + (px[2] - s[di + 2]) * t;
          var ci = Math.min(G - 1, Math.floor((dy + R) / cellSize)) * G + Math.min(G - 1, Math.floor((dx + R) / cellSize));
          sumA[ci * 3] += s[di] * t; sumA[ci * 3 + 1] += s[di + 1] * t; sumA[ci * 3 + 2] += s[di + 2] * t;
          sumB[ci * 3] += r * t; sumB[ci * 3 + 1] += g * t; sumB[ci * 3 + 2] += b * t;
          cw[ci] += t;
          if (write) { o[di] = r; o[di + 1] = g; o[di + 2] = b; }
        }
      }
      var total = 0, weight = 0;
      for (var c = 0; c < G * G; c++) {
        if (!cw[c]) continue;
        var diff = (Math.abs(sumB[c * 3] - sumA[c * 3]) + Math.abs(sumB[c * 3 + 1] - sumA[c * 3 + 1]) + Math.abs(sumB[c * 3 + 2] - sumA[c * 3 + 2])) / 3 / cw[c];
        total += diff * cw[c];
        weight += cw[c];
      }
      return weight ? total / weight : 0;
    }
    function samePos(dx, dy, v) { v.x = dx; v.y = dy; }
    function hueTone(deg) {
      var a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      var m = [
        0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
        0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
        0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072
      ];
      return function (p) {
        var r = p[0], g = p[1], b = p[2];
        p[0] = m[0] * r + m[1] * g + m[2] * b;
        p[1] = m[3] * r + m[4] * g + m[5] * b;
        p[2] = m[6] * r + m[7] * g + m[8] * b;
      };
    }
    // Returns sampler/tone for a pixel edit, or null when the patch cannot host it.
    function photoEdit(kind, cx, cy, R, w, h) {
      var sign = Math.random() < 0.5 ? -1 : 1;
      if (kind === 'color') return { sampler: samePos, tone: hueTone(sign * cfg.hueP) };
      if (kind === 'light') {
        var dl = sign * cfg.lightP * 255;
        return { sampler: samePos, tone: function (p) { p[0] += dl; p[1] += dl; p[2] += dl; } };
      }
      if (kind === 'gray') {
        var ga = cfg.grayP;
        return { sampler: samePos, tone: function (p) {
          var lum = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
          p[0] += (lum - p[0]) * ga; p[1] += (lum - p[1]) * ga; p[2] += (lum - p[2]) * ga;
        } };
      }
      if (kind === 'flip') {
        var horiz = Math.random() < 0.5;
        return { sampler: function (dx, dy, v) { v.x = horiz ? -dx : dx; v.y = horiz ? dy : -dy; } };
      }
      if (kind === 'rotate') {
        var ang = pick([90, 180, 270]) * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang);
        return { sampler: function (dx, dy, v) { v.x = dx * ca - dy * sa; v.y = dx * sa + dy * ca; } };
      }
      if (kind === 'zoom') {
        var k = sign > 0 ? 1 / cfg.scale : cfg.scale;
        return { sampler: function (dx, dy, v) { v.x = dx * k; v.y = dy * k; } };
      }
      // erase: clone-stamp a nearby patch over this one.
      for (var tries = 0; tries < 8; tries++) {
        var a = rand(0, Math.PI * 2);
        var ox = Math.cos(a) * R * 2.2, oy = Math.sin(a) * R * 2.2;
        if (cx + ox < R || cx + ox > w - R || cy + oy < R || cy + oy > h - R) continue;
        return { sampler: function (dx, dy, v) { v.x = dx + ox; v.y = dy + oy; } };
      }
      return null;
    }
    function drawSticker(c, st, emoji) {
      c.save();
      c.font = Math.round(st.s) + 'px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = 'rgba(0,0,0,0.35)';
      c.shadowBlur = 3;
      c.shadowOffsetY = 1;
      c.translate(st.x, st.y);
      c.rotate(st.rot);
      c.fillText(emoji, 0, 0);
      c.restore();
    }

    function buildPhotoLevel(img) {
      var iw = img.naturalWidth, ih = img.naturalHeight;
      if (!iw || !ih) return false;
      var sc = Math.max(W / iw, H / ih), dw = iw * sc, dh = ih * sc;
      lctxA.clearRect(0, 0, W, H);
      lctxA.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      var src;
      try {
        src = lctxA.getImageData(0, 0, layerA.width, layerA.height);
      } catch (err) {
        photoFails = 99; // tainted canvas: CORS is not honoured, photos can never work here
        return false;
      }
      var out = lctxB.createImageData(src.width, src.height);
      out.data.set(src.data);
      var ratio = src.width / W;
      var spots = [];
      var stickers = [];
      function free(x, y, r) {
        return spots.every(function (o) { return Math.hypot(o.x - x, o.y - y) > o.r + r + 6; });
      }
      diffs = [];
      for (var n = 0; n < 400 && diffs.length < cfg.diffs; n++) {
        var kind = pick(cfg.kinds);
        if (kind === 'sticker' || kind === 'missing' || kind === 'swap') {
          var ss = rand(cfg.sticker * 0.85, cfg.sticker * 1.15);
          var st = { x: rand(ss, W - ss), y: rand(ss, H - ss), s: ss, rot: rand(-0.5, 0.5) };
          var sr = Math.max(ss * 0.8, 16);
          if (!free(st.x, st.y, sr)) continue;
          st.a = kind === 'sticker' ? null : pick(STICKERS);
          st.b = kind === 'missing' ? null : pick(STICKERS.filter(function (e) { return e !== st.a; }));
          stickers.push(st);
          spots.push({ x: st.x, y: st.y, r: sr });
          diffs.push({ x: st.x, y: st.y, r: sr, kind: kind, found: false });
          continue;
        }
        var R = rand(cfg.patch * 0.75, cfg.patch);
        var x = rand(R + 6, W - R - 6), y = rand(R + 6, H - R - 6);
        var hitR = Math.max(R * 1.1, 16);
        if (!free(x, y, hitR)) continue;
        var cx = x * ratio, cy = y * ratio, Rd = R * ratio;
        var ed = photoEdit(kind, cx, cy, Rd, src.width, src.height);
        if (!ed) continue;
        var shape = { a1: rand(0.08, 0.18), p1: rand(0, 6.3), a2: rand(0.04, 0.1), p2: rand(0, 6.3) };
        // Flat areas (sky, walls) hide flips and colour shifts; skip spots nobody could see.
        var vis = patchPass(src, out, cx, cy, Rd, ed.sampler, ed.tone, false, 1, shape);
        if (vis < cfg.minDiff) continue;
        // Tone down loud edits to the level's ceiling; score is roughly linear in alpha.
        var alpha = Math.min(1, cfg.maxDiff / vis);
        if (alpha < 0.55) continue; // a faint ghost of a large move looks like a smudge, not a difference
        if (alpha < 1 && patchPass(src, out, cx, cy, Rd, ed.sampler, ed.tone, false, alpha, shape) < cfg.minDiff) continue;
        patchPass(src, out, cx, cy, Rd, ed.sampler, ed.tone, true, alpha, shape);
        spots.push({ x: x, y: y, r: hitR });
        diffs.push({ x: x, y: y, r: hitR, kind: kind, found: false });
      }
      if (diffs.length < Math.min(3, cfg.diffs)) return false;
      lctxB.putImageData(out, 0, 0);
      // Identical decoy stickers on both sides so sticker differences do not stand out.
      for (var d = 0, tries = 0; d < cfg.decoys && tries < 200; tries++) {
        var ds = rand(cfg.sticker * 0.85, cfg.sticker * 1.15);
        var dc = { x: rand(ds, W - ds), y: rand(ds, H - ds), s: ds, rot: rand(-0.5, 0.5) };
        if (!free(dc.x, dc.y, ds * 0.8)) continue;
        spots.push({ x: dc.x, y: dc.y, r: ds * 0.8 });
        dc.a = dc.b = pick(STICKERS);
        stickers.push(dc);
        d++;
      }
      stickers.forEach(function (s) {
        if (s.a) drawSticker(lctxA, s, s.a);
        if (s.b) drawSticker(lctxB, s, s.b);
      });
      return true;
    }

    function randShape(minS) {
      var s = rand(Math.max(minS, cfg.sMin), cfg.sMax);
      return {
        type: pick(SHAPES), x: rand(s, W - s), y: rand(s, H - s), s: s, rot: rand(0, 360),
        h: Math.floor(rand(0, 360)), sat: Math.floor(rand(55, 85)), l: Math.floor(rand(38, 66))
      };
    }

    function changeShape(kind, sh) {
      var d = $.extend({}, sh);
      var sign = Math.random() < 0.5 ? -1 : 1;
      if (kind === 'color') d.h = (sh.h + sign * cfg.hue + 360) % 360;
      else if (kind === 'light') d.l = sh.l > 52 ? sh.l - cfg.light : sh.l + cfg.light;
      else if (kind === 'size') d.s = sh.s * (sign > 0 ? cfg.scale : 1 / cfg.scale);
      else if (kind === 'rotate') d.rot = sh.rot + sign * cfg.rot;
      else if (kind === 'move') {
        var a = rand(0, Math.PI * 2);
        d.x = Math.max(sh.s, Math.min(W - sh.s, sh.x + Math.cos(a) * cfg.move));
        d.y = Math.max(sh.s, Math.min(H - sh.s, sh.y + Math.sin(a) * cfg.move));
      } else if (kind === 'shape') d.type = pick(SHAPES.filter(function (t) { return t !== sh.type; }));
      return d;
    }

    // Photo scene when reachable, else the offline shape scene; calls done() once boards are painted.
    function buildLevel(done) {
      cfg = levelConfig(level);
      diffs = [];
      misses = [];
      hint = null;
      timeLeft = cfg.time;
      state = 'loading';
      showOverlay('กำลังโหลดภาพ...', 'ด่าน ' + level, '');
      var token = ++buildToken;
      takePhoto(function (img) {
        if (token !== buildToken) return; // restarted while loading
        var ok = false;
        if (img) {
          ok = buildPhotoLevel(img);
          if (ok) photoFails = 0;
        } else {
          photoFails++;
        }
        if (!ok) buildShapeLevel();
        else prefetchPhoto();
        needBuild = false;
        state = 'ready';
        done();
      });
    }

    function buildShapeLevel() {
      var bgHue = Math.floor(rand(0, 360));
      var blobs = [];
      for (var b = 0; b < 8; b++) blobs.push({ x: rand(0, W), y: rand(0, H), r: rand(40, 110), h: (bgHue + rand(-60, 60) + 360) % 360 });
      var base = [];
      for (var i = 0; i < cfg.shapes; i++) base.push(randShape(0));

      // Changed shapes go on top so nothing can hide a difference.
      var left = [], right = [], tops = [];
      diffs = [];
      function clear(x, y, r) {
        return diffs.every(function (d) { return Math.hypot(d.x - x, d.y - y) > d.r + r + 6; });
      }
      var pool = shuffle(base.slice());
      var used = [];
      for (var k = 0; k < pool.length && diffs.length < cfg.diffs; k++) {
        var sh = pool[k];
        var kind = pick(DIFF_KINDS);
        if (kind === 'extra') sh = randShape(cfg.sMin + 3);
        else if (sh.s < cfg.sMin + 3) continue;
        // Round shapes look the same rotated.
        if (kind === 'rotate' && (sh.type === 'circle' || sh.type === 'ring')) kind = 'color';
        var r = Math.max(sh.s * 1.15, 16) + (kind === 'move' ? cfg.move : 0);
        if (!clear(sh.x, sh.y, r)) continue;
        diffs.push({ x: sh.x, y: sh.y, r: r, kind: kind, found: false });
        if (kind !== 'extra') used.push(sh);
        tops.push({ a: kind === 'extra' ? null : sh, b: kind === 'missing' ? null : (kind === 'extra' ? sh : changeShape(kind, sh)) });
      }
      base.forEach(function (sh) {
        if (used.indexOf(sh) !== -1) return;
        left.push(sh);
        right.push(sh);
      });
      tops.forEach(function (t) {
        if (t.a) left.push(t.a);
        if (t.b) right.push(t.b);
      });
      paintScene(lctxA, bgHue, blobs, left);
      paintScene(lctxB, bgHue, blobs, right);
    }

    function paintScene(c, bgHue, blobs, list) {
      var g = c.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, 'hsl(' + bgHue + ',40%,88%)');
      g.addColorStop(1, 'hsl(' + ((bgHue + 40) % 360) + ',45%,76%)');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      blobs.forEach(function (bl) {
        c.fillStyle = 'hsla(' + bl.h + ',50%,60%,0.18)';
        c.beginPath();
        c.arc(bl.x, bl.y, bl.r, 0, Math.PI * 2);
        c.fill();
      });
      list.forEach(function (sh) { drawShape(c, sh); });
    }

    function drawShape(c, sh) {
      var s = sh.s, i, a;
      c.save();
      c.translate(sh.x, sh.y);
      c.rotate(sh.rot * Math.PI / 180);
      c.fillStyle = 'hsl(' + sh.h + ',' + sh.sat + '%,' + sh.l + '%)';
      c.strokeStyle = 'rgba(0,0,0,0.28)';
      c.lineWidth = 1;
      c.beginPath();
      if (sh.type === 'circle') c.arc(0, 0, s, 0, Math.PI * 2);
      else if (sh.type === 'ring') {
        c.arc(0, 0, s, 0, Math.PI * 2);
        c.moveTo(s * 0.55, 0);
        c.arc(0, 0, s * 0.55, 0, Math.PI * 2, true);
      } else if (sh.type === 'rect') c.rect(-s, -s * 0.6, s * 2, s * 1.2);
      else if (sh.type === 'diamond') {
        c.moveTo(0, -s); c.lineTo(s * 0.62, 0); c.lineTo(0, s); c.lineTo(-s * 0.62, 0); c.closePath();
      } else if (sh.type === 'tri') {
        for (i = 0; i < 3; i++) {
          a = -Math.PI / 2 + i * Math.PI * 2 / 3;
          if (i) c.lineTo(Math.cos(a) * s, Math.sin(a) * s); else c.moveTo(Math.cos(a) * s, Math.sin(a) * s);
        }
        c.closePath();
      } else {
        for (i = 0; i < 10; i++) {
          a = -Math.PI / 2 + i * Math.PI / 5;
          var rr = i % 2 ? s * 0.45 : s;
          if (i) c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        c.closePath();
      }
      c.fill();
      c.stroke();
      c.restore();
    }

    function ring(c, x, y, r, color, width, dash) {
      c.save();
      c.setLineDash(dash || []);
      c.lineWidth = width + 2;
      c.strokeStyle = 'rgba(255,255,255,0.85)';
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.stroke();
      c.lineWidth = width;
      c.strokeStyle = color;
      c.stroke();
      c.restore();
    }
    function drawMarkers(c) {
      diffs.forEach(function (d) {
        if (d.found) ring(c, d.x, d.y, d.r, '#22c55e', 3);
        else if (state === 'over') ring(c, d.x, d.y, d.r, '#f43f5e', 3, [6, 4]);
      });
      if (hint) {
        var pulse = 1 + Math.sin(hint.t * 8) * 0.12;
        ring(c, hint.x, hint.y, hint.r * 1.6 * pulse, '#facc15', 3, [5, 5]);
      }
      misses.forEach(function (m) {
        c.save();
        c.globalAlpha = Math.max(0, 1 - m.t / MISS_TIME);
        c.strokeStyle = '#ef4444';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(m.x - 8, m.y - 8); c.lineTo(m.x + 8, m.y + 8);
        c.moveTo(m.x + 8, m.y - 8); c.lineTo(m.x - 8, m.y + 8);
        c.stroke();
        c.restore();
      });
    }
    function draw() {
      [[ctxA, layerA], [ctxB, layerB]].forEach(function (p) {
        p[0].clearRect(0, 0, W, H);
        p[0].drawImage(p[1], 0, 0, W, H);
        drawMarkers(p[0]);
      });
    }

    function foundCount() { return diffs.filter(function (d) { return d.found; }).length; }
    function setHud(key, value) {
      if (hudShown[key] === value) return;
      hudShown[key] = value;
      $hud[key].text(value);
    }
    function renderHud() {
      setHud('level', level);
      setHud('score', score);
      setHud('found', foundCount() + '/' + diffs.length);
      setHud('time', Math.ceil(Math.max(0, timeLeft)));
      setHud('best', best);
      setHud('hints', hints);
      setHud('extends', extendsLeft);
      var pct = cfg ? Math.min(1, Math.max(0, timeLeft / cfg.time)) : 1;
      $timebar.css({ width: (pct * 100) + '%', background: pct > 0.5 ? '#22c55e' : (pct > 0.2 ? '#f59e0b' : '#ef4444') });
    }
    // Opaque overlay hides the boards so they cannot be studied off the clock.
    function showOverlay(title, sub, btn, seeThrough) {
      $overlayTitle.text(title);
      $overlaySub.text(sub);
      $start.text(btn).toggle(!!btn);
      $overlay.css('background', seeThrough ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.92)').css('display', 'flex');
    }
    function levelInfo() {
      var c = levelConfig(level);
      return 'หา ' + c.diffs + ' จุดต่าง ภายใน ' + c.time + ' วินาที';
    }
    function saveBest() {
      if (score > best) { best = score; storeSet(BEST_KEY, String(best)); }
      if (level > bestLevel) { bestLevel = level; storeSet(BEST_LEVEL_KEY, String(bestLevel)); }
    }

    function newGame() {
      level = 1;
      score = 0;
      hints = START_HINTS;
      extendsLeft = START_EXTENDS;
      renderHud();
      buildLevel(function () {
        showOverlay('ด่าน 1', levelInfo() + '\nคลิกผิดเสีย ' + MISS_PENALTY + ' วินาที' + (bestLevel ? '\nด่านสูงสุดที่เคยไป: ' + bestLevel : ''), 'เริ่มเกม');
        renderHud();
        draw();
      });
    }
    function pause() {
      if (state !== 'playing') return;
      state = 'paused';
      showOverlay('หยุดชั่วคราว', 'กด Space หรือปุ่มด้านล่างเพื่อเล่นต่อ', 'เล่นต่อ');
    }
    function play() {
      if (state === 'over') { newGame(); return; }
      if (state === 'playing' || state === 'loading') return;
      if (needBuild) { buildLevel(play); return; }
      state = 'playing';
      $overlay.hide();
      renderHud();
      if (running) return;
      running = true;
      lastTs = 0;
      requestAnimationFrame(frame);
    }
    function levelCleared() {
      var bonus = Math.ceil(timeLeft) * 10 * level;
      score += bonus;
      saveBest();
      level++;
      if ((level - 1) % 3 === 0) hints++;
      if ((level - 1) % 4 === 0) extendsLeft++;
      needBuild = true;
      state = 'cleared';
      showOverlay('ผ่านด่าน ' + (level - 1) + '!', 'โบนัสเวลา +' + bonus + '\nด่าน ' + level + ': ' + levelInfo(), 'ด่านถัดไป', true);
    }
    function gameOver() {
      timeLeft = 0;
      state = 'over';
      saveBest();
      showOverlay('หมดเวลา!', 'ไปถึงด่าน ' + level + ' · คะแนน ' + score + '\nวงสีแดงคือจุดที่ยังหาไม่เจอ', 'เล่นอีกครั้ง', true);
    }

    function frame(ts) {
      // Leaving the view hides the canvas; stop the clock instead of running blind.
      if (canvasA.offsetParent === null) pause();
      if (state !== 'playing') { running = false; renderHud(); draw(); return; }
      var dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.1) : 0;
      lastTs = ts;
      timeLeft -= dt;
      for (var i = misses.length - 1; i >= 0; i--) {
        misses[i].t += dt;
        if (misses[i].t >= MISS_TIME) misses.splice(i, 1);
      }
      if (hint) {
        hint.t += dt;
        if (hint.t >= HINT_TIME || hint.src.found) hint = null;
      }
      if (timeLeft <= 0) gameOver();
      renderHud();
      draw();
      if (state === 'playing') requestAnimationFrame(frame); else running = false;
    }

    function onBoardClick(e) {
      if (state !== 'playing') return;
      var rect = this.getBoundingClientRect();
      if (!rect.width) return;
      var x = (e.clientX - rect.left) / rect.width * W;
      var y = (e.clientY - rect.top) / rect.height * H;
      var hit = null, hitDist = Infinity;
      for (var i = 0; i < diffs.length; i++) {
        var dist = Math.hypot(diffs[i].x - x, diffs[i].y - y);
        if (dist <= diffs[i].r && dist < hitDist) { hit = diffs[i]; hitDist = dist; }
      }
      if (hit && hit.found) return; // re-clicking a found spot is free
      if (hit) {
        hit.found = true;
        score += 100 * level;
        if (foundCount() === diffs.length) levelCleared();
      } else {
        misses.push({ x: x, y: y, t: 0 });
        timeLeft -= MISS_PENALTY;
        if (timeLeft <= 0) gameOver();
      }
      renderHud();
      draw();
    }

    canvasA.addEventListener('pointerdown', onBoardClick);
    canvasB.addEventListener('pointerdown', onBoardClick);
    $start.on('click', play);
    $('#sd-btn-pause').on('click', function () {
      if (state === 'playing') pause(); else if (state === 'paused') play();
    });
    $('#sd-btn-restart').on('click', newGame);
    $('#sd-btn-hint').on('click', function () {
      if (state !== 'playing' || hints <= 0 || hint) return;
      var left = diffs.filter(function (d) { return !d.found; });
      if (!left.length) return;
      hints--;
      // Circle is offset and enlarged so the hint narrows the area without giving the exact spot.
      var d = pick(left);
      var off = d.r * 0.5, a = rand(0, Math.PI * 2);
      hint = { x: d.x + Math.cos(a) * off, y: d.y + Math.sin(a) * off, r: d.r, src: d, t: 0 };
      renderHud();
    });

    $('#sd-btn-extend').on('click', function () {
      if (state !== 'playing' || extendsLeft <= 0) return;
      extendsLeft--;
      timeLeft += EXTEND_SEC;
      renderHud();
    });

    $(document).on('keydown', function (e) {
      if (canvasA.offsetParent === null) return;
      if ($(e.target).is('input, textarea, select, button, [contenteditable]')) return;
      if (e.key !== ' ' && e.key !== 'Spacebar') return;
      e.preventDefault();
      if (e.originalEvent.repeat) return;
      if (state === 'playing') pause(); else play();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) pause();
    });
    $stage.on('contextmenu', function (e) { e.preventDefault(); });

    newGame();
  }

})(jQuery);
