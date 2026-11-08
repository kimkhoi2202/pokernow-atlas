// PokerNow log files imported on the journal's Settings page (AtlasHistory.parseLogFile).
const test=require('node:test');
const assert=require('node:assert/strict');
const H=require('../extension/history-core.js');

const start='-- starting hand #12 (id: abc) No Limit Texas Hold\'em (dealer: "Khoi @ k1") --';

test('a PokerNow CSV download reads entry and order, quotes and all',()=>{
  const csv='﻿entry,at,order\r\n'+
    `"${start.replace(/"/g,'""')}",2026-11-07T10:00:00.000Z,179350105600000\r\n`+
    '"""Ana @ a1"" calls 20, then ""Bo @ b2"" folds",2026-11-07T10:00:01.000Z,179350105700000\r\n';
  assert.deepEqual(H.parseLogFile(csv,'poker_now_log_abc.csv'),[
    {msg:start,createdAt:'179350105600000'},
    {msg:'"Ana @ a1" calls 20, then "Bo @ b2" folds',createdAt:'179350105700000'}
  ]);
});

test('a CSV without an order column takes its time from the at column',()=>{
  const [e]=H.parseLogFile(`entry,at\n"${start.replace(/"/g,'""')}",2026-11-07T10:00:00.000Z\n`,'log.csv');
  assert.equal(e.createdAt,String(Date.parse('2026-11-07T10:00:00.000Z')*100));
});

test('Atlas’s JSON export and a bare JSON list both read',()=>{
  const entries=[{msg:start,createdAt:'179350105600000'}];
  assert.deepEqual(H.parseLogFile(JSON.stringify(entries),'Atlas-abc-public-log.json'),entries);
  assert.deepEqual(H.parseLogFile(JSON.stringify({entries}),'export.JSON'),entries);
});

test('lines about your own cards and malformed entries are left out',()=>{
  const list=[{msg:start,createdAt:'1'},{msg:'Your hand is A♠, K♠',createdAt:'2'},{msg:'no time'},{msg:'bad time',createdAt:'12a'},{msg:42,createdAt:'3'},null];
  assert.deepEqual(H.parseLogFile(JSON.stringify(list),'log.json'),[{msg:start,createdAt:'1'}]);
});

test('a file with no usable entries is refused, and a CSV needs an entry column',()=>{
  assert.throws(()=>H.parseLogFile('[]','log.json'),/No supported public log entries/);
  assert.throws(()=>H.parseLogFile('{"hands":[]}','log.json'),/No supported public log entries/);
  assert.throws(()=>H.parseLogFile('message,at\nhello,2026-11-07\n','log.csv'),/entry column/);
  assert.throws(()=>H.parseLogFile('{not json','log.json'),SyntaxError);
});
