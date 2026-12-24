// The site a Node tool runs for (yarn tool <site> <script>, which sets ATLAS_SITE): its config and folders.
import fs from 'node:fs';

if (!process.env.ATLAS_SITE) throw new Error('run through yarn: yarn tool <site> <script> [args]');
export const SITE = JSON.parse(fs.readFileSync(process.env.ATLAS_SITE, 'utf8'));
export const PUBLIC = SITE.paths.public;
export const UA = SITE.userAgent;
