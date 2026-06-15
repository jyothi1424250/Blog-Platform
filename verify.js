const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');

const PORT = 3001;
const BASE_URL = `http://localhost:${PORT}`;
let serverProcess = null;

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Simple test assertion helper
function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion Failed: ${message}`);
  }
  console.log(`  ✓ Pass: ${message}`);
}

async function runTests() {
  console.log('Starting Integration Tests...');
  
  // 1. Start the server in a separate process
  console.log(`Spawning server process on port ${PORT}...`);
  serverProcess = fork(path.join(__dirname, 'server.js'), [], {
    env: { ...process.env, PORT: PORT.toString(), JWT_SECRET: 'test_jwt_secret_key' },
    silent: true
  });

  // Log server output to console
  serverProcess.stdout.on('data', (data) => {
    // console.log(`[Server]: ${data.toString().trim()}`);
  });
  
  serverProcess.stderr.on('data', (data) => {
    console.error(`[Server Error]: ${data.toString().trim()}`);
  });

  // Wait for server to boot and database to initialize
  await sleep(2000);

  let testToken = null;
  let testPostId = null;
  let testCommentId = null;
  const testUsername = `testuser_${Date.now()}`;
  const testEmail = `test_${Date.now()}@example.com`;
  const testPassword = 'password123';

  try {
    // Test 1: Register User
    console.log('\n--- Test 1: User Registration ---');
    const registerResponse = await fetch(`${BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: testUsername,
        email: testEmail,
        password: testPassword
      })
    });
    
    assert(registerResponse.status === 201, `Status should be 201, got ${registerResponse.status}`);
    const registerData = await registerResponse.json();
    assert(!!registerData.token, 'Should return a JWT token');
    assert(registerData.user.username === testUsername, `Username should be ${testUsername}`);
    testToken = registerData.token;

    // Test 2: Login User
    console.log('\n--- Test 2: User Login ---');
    const loginResponse = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: testUsername,
        password: testPassword
      })
    });
    
    assert(loginResponse.status === 200, `Status should be 200, got ${loginResponse.status}`);
    const loginData = await loginResponse.json();
    assert(!!loginData.token, 'Should return a login token');
    
    // Test 3: Get current user details (/api/auth/me)
    console.log('\n--- Test 3: Get Current User (Auth Middleware) ---');
    const meResponse = await fetch(`${BASE_URL}/api/auth/me`, {
      headers: { 'Authorization': `Bearer ${testToken}` }
    });
    assert(meResponse.status === 200, `Status should be 200, got ${meResponse.status}`);
    const meData = await meResponse.json();
    assert(meData.user.username === testUsername, `Username should match`);
    
    // Test 4: Create Blog Post
    console.log('\n--- Test 4: Create Blog Post ---');
    const createPostResponse = await fetch(`${BASE_URL}/api/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${testToken}`
      },
      body: JSON.stringify({
        title: 'Verifying Automated Test Title',
        content: 'This post is automatically generated for endpoint verification.'
      })
    });
    assert(createPostResponse.status === 201, `Status should be 201, got ${createPostResponse.status}`);
    const createPostData = await createPostResponse.json();
    assert(createPostData.post.title === 'Verifying Automated Test Title', 'Title should match');
    testPostId = createPostData.post.id;
    assert(!!testPostId, 'Post ID should be generated');

    // Test 5: Get All Posts
    console.log('\n--- Test 5: Get All Posts ---');
    const getPostsResponse = await fetch(`${BASE_URL}/api/posts`);
    assert(getPostsResponse.status === 200, `Status should be 200, got ${getPostsResponse.status}`);
    const getPostsData = await getPostsResponse.json();
    assert(Array.isArray(getPostsData.posts), 'Response posts should be an array');
    assert(getPostsData.posts.length >= 1, 'Should contain at least one post');
    const foundPost = getPostsData.posts.find(p => p.id === testPostId);
    assert(!!foundPost, 'Our created post should be present in the feed list');
    assert(foundPost.author_username === testUsername, 'Author username should match');

    // Test 6: Create Comment on Post
    console.log('\n--- Test 6: Add Comment to Post ---');
    const addCommentResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${testToken}`
      },
      body: JSON.stringify({
        content: 'This is a test comment by verification script.'
      })
    });
    assert(addCommentResponse.status === 201, `Status should be 201, got ${addCommentResponse.status}`);
    const addCommentData = await addCommentResponse.json();
    assert(addCommentData.comment.content === 'This is a test comment by verification script.', 'Comment content matches');
    testCommentId = addCommentData.comment.id;
    assert(!!testCommentId, 'Comment ID should be generated');

    // Test 7: Get Single Post Details (including comments)
    console.log('\n--- Test 7: Get Single Post Details and Comments ---');
    const getPostDetailResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}`);
    assert(getPostDetailResponse.status === 200, `Status should be 200, got ${getPostDetailResponse.status}`);
    const getPostDetailData = await getPostDetailResponse.json();
    assert(getPostDetailData.post.title === 'Verifying Automated Test Title', 'Detail title matches');
    assert(getPostDetailData.comments.length === 1, 'Should return exactly 1 comment');
    assert(getPostDetailData.comments[0].id === testCommentId, 'Returned comment ID matches');

    // Test 8: Edit Blog Post
    console.log('\n--- Test 8: Edit Blog Post ---');
    const editPostResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${testToken}`
      },
      body: JSON.stringify({
        title: 'Verifying Automated Test Title (Updated)',
        content: 'This post content has been modified by the verification script.'
      })
    });
    assert(editPostResponse.status === 200, `Status should be 200, got ${editPostResponse.status}`);
    const editPostData = await editPostResponse.json();
    assert(editPostData.post.title === 'Verifying Automated Test Title (Updated)', 'Updated title matches');

    // Test 9: Delete Comment
    console.log('\n--- Test 9: Delete Comment ---');
    const deleteCommentResponse = await fetch(`${BASE_URL}/api/comments/${testCommentId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${testToken}` }
    });
    assert(deleteCommentResponse.status === 200, `Status should be 200, got ${deleteCommentResponse.status}`);
    
    // Verify comment is deleted
    const verifyCommentDelResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}`);
    const verifyCommentDelData = await verifyCommentDelResponse.json();
    assert(verifyCommentDelData.comments.length === 0, 'Comments array should be empty now');

    // Test 10: Delete Blog Post
    console.log('\n--- Test 10: Delete Blog Post ---');
    const deletePostResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${testToken}` }
    });
    assert(deletePostResponse.status === 200, `Status should be 200, got ${deletePostResponse.status}`);

    // Verify post is deleted
    const verifyPostDelResponse = await fetch(`${BASE_URL}/api/posts/${testPostId}`);
    assert(verifyPostDelResponse.status === 404, `Post should be not found (404), got ${verifyPostDelResponse.status}`);

    console.log('\n======================================');
    console.log('ALL TESTS COMPLETED SUCCESSFULLY! 🎉');
    console.log('======================================');
    cleanup(0);
  } catch (error) {
    console.error('\n❌ TEST SUITE FAILED:', error);
    cleanup(1);
  }
}

function cleanup(exitCode) {
  if (serverProcess) {
    console.log('Stopping server process...');
    serverProcess.kill('SIGTERM');
  }
  
  // Delete the test SQLite db if it was created
  try {
    const dbFilePath = path.join(__dirname, 'blog.db');
    if (fs.existsSync(dbFilePath)) {
      // Keep or delete? Let's keep it so user can run node server.js with it pre-initialized,
      // but if we want fresh starts, that's fine.
    }
  } catch (err) {}
  
  process.exit(exitCode);
}

runTests();
