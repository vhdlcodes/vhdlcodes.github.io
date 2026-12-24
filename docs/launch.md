# Putting the site on GitHub Pages

Everything below is done by hand, once. After that, every push to `main`
is checked, built and published by `.github/workflows/deploy.yml`.

## What vhdlcodes.com is today (checked 24 December 2026)

- The live page is one page made with GoDaddy Website Builder.
- DNS is at GoDaddy (`ns65`/`ns66.domaincontrol.com`).
- Email for the domain runs on Microsoft 365. Its records (`MX`, the `TXT`
  records for SPF and `MS=...`, `autodiscover`, `sip`, `lyncdiscover`,
  `email`) must stay exactly as they are.
- The site has told browsers to use HTTPS only (HSTS). Until GitHub has made
  its certificate, returning visitors get an error and not a plain page.
  That is why the new site is tried on a subdomain first.

## 1. Repository

GitHub Pages is free for public repositories. The whole git history becomes
public with the push, including the author email on each commit. To publish
without the history, make one fresh commit of the same files and work on
from that branch (nothing in the folder changes):

    git branch launch $(git commit-tree 'maker-heaven^{tree}' -m "vhdlcodes.com")
    git remote add origin <address of the new repository>
    git push origin launch:main

In the repository: Settings, Pages, Source: "GitHub Actions".

## 2. Try it on a subdomain

The site uses addresses from the root, so it does not work under
`<user>.github.io/<repository>/`. Use a subdomain:

1. GitHub, account Settings, Pages, "Add a domain": `vhdlcodes.com`. Add the
   `TXT` record it shows at GoDaddy. This stops anyone else from claiming it.
2. GoDaddy DNS: add `CNAME`, name `new`, value `<user>.github.io`.
3. Repository Settings, Pages, Custom domain: `new.vhdlcodes.com`. Wait for
   the certificate, then tick "Enforce HTTPS".
4. Look at the site, on a phone too. The old site is untouched.

## 3. Move the real domain

1. Write down the present records so the move can be undone:
   `A @ 13.248.243.5`, `A @ 76.223.105.230`, `CNAME www vhdlcodes.com`.
2. GoDaddy: disconnect the domain from Website Builder, or it keeps its
   `A` records locked.
3. Replace the two `A` records for `@` with four:
   `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`.
   Add four `AAAA` records: `2606:50c0:8000::153`, `2606:50c0:8001::153`,
   `2606:50c0:8002::153`, `2606:50c0:8003::153`.
4. Point `CNAME www` at `<user>.github.io`.
5. Repository Settings, Pages, Custom domain: `vhdlcodes.com`. The certificate
   usually takes minutes, but allow a day. Then tick "Enforce HTTPS".
6. Send and receive one email on the domain.
7. Remove the `new` record. Submit `https://vhdlcodes.com/sitemap-index.xml`
   to Google Search Console.

To undo: put the records from step 1 back and connect Website Builder again.
Do not cancel the GoDaddy website plan until the new site has run for a while.

## Old addresses

Articles from the Blogger and Hugo years that have an equal here are forwarded:
see `src/data/old-addresses.ts`. The others reach the "page not found" page, as
they do today.
