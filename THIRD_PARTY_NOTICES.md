# Third-party notices

Tabbypad Markdown ships every dependency as a vendored, unmodified file under
`js/vendor/` and `css/`. No package manager, bundler or CDN is involved at run
time, so each library below keeps its own license header in place.

| Component | Version | License | Files |
| --- | --- | --- | --- |
| [markdown-it](https://github.com/markdown-it/markdown-it) | 15.0.3 | MIT | `js/vendor/markdown-it.esm.min.mjs`, `js/vendor/markdown-it.LICENSE.txt` |
| [jQuery](https://jquery.com/) (slim build) | 3.5.1 | MIT | `js/vendor/jquery-3.5.1.slim.min.js` |
| [Popper](https://popper.js.org/) | 2.9.2 | MIT | `js/vendor/popper.min.js` |
| [Bootstrap](https://getbootstrap.com/) | 4.5.2 | MIT | `css/bootstrap.min.css`, `js/vendor/bootstrap.min.js` |
| [JSZip](https://stuk.github.io/jszip/) | 3.10.1 | MIT (or GPLv3) | `js/vendor/jszip.min.js` |
| [@formkit/auto-animate](https://auto-animate.formkit.com/) | vendored ESM build | MIT | `js/vendor/auto-animate.es.mjs` |

`css/bootstrap.min.css` and `js/vendor/bootstrap.min.js` are distributed
together as the Bootstrap 4.5.2 browser distribution.

## Upstream project

Tabbypad Markdown is a fork of **Tabbypad**, part of
[notepad.js.org](https://notepad.js.org/tabbypad/), MIT licensed by Amit
Merchant and published in
[amitmerchant1990/notepad](https://github.com/amitmerchant1990/notepad).

The upstream MIT text is reproduced in [LICENSE.txt](LICENSE.txt), with the
fork's copyright added alongside Amit Merchant's.
