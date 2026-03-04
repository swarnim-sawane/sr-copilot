// src/test-slack.ts
import dotenv from 'dotenv';
import { searchSlackMessages, testSlackConnection } from './slack.js';
import path from 'path';
import { fileURLToPath } from 'url';

// Get the directory name in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from parent directory (backend folder)
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function test() {
  console.log('🔍 Testing Slack integration...\n');

  // Debug: Check if tokens are loaded
  console.log('XOXC Token present:', !!process.env.SLACK_XOXC_TOKEN);
  console.log('XOXD Token present:', !!process.env.SLACK_XOXD_TOKEN);
  console.log('');

  console.log('Test 1: Authentication...');
  const connected = await testSlackConnection();
  
  if (!connected) {
    console.error('❌ Failed to connect to Slack');
    return;
  }

  console.log('\n');

  console.log('Test 2: Searching for "database"...');
  try {
    const results = await searchSlackMessages({
      query: 'database',
      limit: 5
    });

    console.log(`✅ Found ${results.length} messages:\n`);
    
    results.forEach((msg, i) => {
      console.log(`${i + 1}. [#${msg.channel}] @${msg.user}`);
      console.log(`   ${msg.text.substring(0, 150)}...`);
      console.log(`   ${msg.url}`);
      console.log('');
    });

    if (results.length === 0) {
      console.log('No results found. Try a different query.');
    }

  } catch (error: any) {
    console.error('❌ Search failed:', error.message);
  }
}

test().catch(console.error);
