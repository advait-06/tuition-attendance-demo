# Amplify-ready static attendance demo

This folder contains the files from `classroom-pages-site-v6.zip` plus a minimal npm build setup for the existing Amplify commands (`npm install`, `npm run build`, output `dist`).

To apply it to the connected GitHub repository, copy these files and folders to the repository root, commit them to `main`, and push. That push will trigger Amplify's production build.

Build locally with:

```sh
npm install
npm run build
```

The static app stores its records in the browser's IndexedDB. It does not currently use the Amplify backend for shared student or attendance records.
