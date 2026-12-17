import {existsSync} from 'node:fs';
import {chromium} from 'playwright-core';

export const executable=[
  process.env.UI_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/chromium','/usr/bin/google-chrome','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  chromium.executablePath()
].find(p=>p&&existsSync(p));
