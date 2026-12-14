import {mkdir,copyFile} from 'node:fs/promises';
await mkdir(new URL('../dist/vendor/',import.meta.url),{recursive:true});
await copyFile(new URL('../node_modules/exceljs/dist/exceljs.min.js',import.meta.url),new URL('../dist/vendor/exceljs.min.js',import.meta.url));
console.log('SPREADSHEET_ASSET_READY');
