const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
require('dotenv').config();

const { getDb, initDb } = require('./database');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'premium_blog_secret_key_2026';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Authentication Middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// Helper to generate token
function generateToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, email: user.email },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

// AUTHENTICATION API
// Register
app.post('/api/auth/register', async (req, res) => {
  const { username, email, password } = req.body;
  
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'All fields are required' });
  }

  try {
    const db = await getDb();
    
    // Hash password
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(password, saltRounds);
    
    // Insert user
    const result = await db.run(
      'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
      [username.trim(), email.trim().toLowerCase(), passwordHash]
    );
    
    const newUser = {
      id: result.lastID,
      username: username.trim(),
      email: email.trim().toLowerCase()
    };
    
    const token = generateToken(newUser);
    
    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: newUser
    });
  } catch (error) {
    if (error.message.includes('UNIQUE constraint failed: users.username')) {
      return res.status(400).json({ error: 'Username is already taken' });
    }
    if (error.message.includes('UNIQUE constraint failed: users.email')) {
      return res.status(400).json({ error: 'Email is already registered' });
    }
    console.error('Registration Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Login
app.post('/api/auth/login', async (req, res) => {
  const { identifier, password } = req.body; // identifier can be email or username
  
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Identifier and password are required' });
  }

  try {
    const db = await getDb();
    
    // Find user by username or email
    const user = await db.get(
      'SELECT * FROM users WHERE username = ? OR email = ?',
      [identifier.trim(), identifier.trim().toLowerCase()]
    );
    
    if (!user) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }
    
    // Compare password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }
    
    const loggedUser = {
      id: user.id,
      username: user.username,
      email: user.email
    };
    
    const token = generateToken(loggedUser);
    
    res.json({
      message: 'Login successful',
      token,
      user: loggedUser
    });
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get current user details
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const db = await getDb();
    const user = await db.get(
      'SELECT id, username, email, created_at FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ user });
  } catch (error) {
    console.error('Get User Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// POSTS API
// Get all posts with author username and comment count
app.get('/api/posts', async (req, res) => {
  try {
    const db = await getDb();
    const posts = await db.all(`
      SELECT 
        p.id, p.title, p.content, p.author_id, p.created_at, p.updated_at,
        u.username AS author_username,
        COUNT(c.id) AS comment_count
      FROM posts p
      JOIN users u ON p.author_id = u.id
      LEFT JOIN comments c ON p.id = c.post_id
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `);
    res.json({ posts });
  } catch (error) {
    console.error('Get Posts Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Get single post with details and its comments
app.get('/api/posts/:id', async (req, res) => {
  const postId = parseInt(req.params.id);
  
  try {
    const db = await getDb();
    
    // Get post
    const post = await db.get(`
      SELECT p.*, u.username AS author_username
      FROM posts p
      JOIN users u ON p.author_id = u.id
      WHERE p.id = ?
    `, [postId]);
    
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }
    
    // Get comments
    const comments = await db.all(`
      SELECT c.*, u.username AS author_username
      FROM comments c
      JOIN users u ON c.author_id = u.id
      WHERE c.post_id = ?
      ORDER BY c.created_at ASC
    `, [postId]);
    
    res.json({ post, comments });
  } catch (error) {
    console.error('Get Post Detail Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Create Post
app.post('/api/posts', authenticateToken, async (req, res) => {
  const { title, content } = req.body;
  
  if (!title || !content) {
    return res.status(400).json({ error: 'Title and content are required' });
  }

  try {
    const db = await getDb();
    const result = await db.run(
      'INSERT INTO posts (title, content, author_id) VALUES (?, ?, ?)',
      [title.trim(), content.trim(), req.user.id]
    );
    
    const newPost = {
      id: result.lastID,
      title: title.trim(),
      content: content.trim(),
      author_id: req.user.id,
      author_username: req.user.username,
      comment_count: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    
    res.status(201).json({
      message: 'Post created successfully',
      post: newPost
    });
  } catch (error) {
    console.error('Create Post Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update Post
app.put('/api/posts/:id', authenticateToken, async (req, res) => {
  const postId = parseInt(req.params.id);
  const { title, content } = req.body;
  
  if (!title || !content) {
    return res.status(400).json({ error: 'Title and content are required' });
  }

  try {
    const db = await getDb();
    
    // Verify post ownership
    const post = await db.get('SELECT * FROM posts WHERE id = ?', [postId]);
    
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }
    
    if (post.author_id !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to update this post' });
    }
    
    // Update
    await db.run(
      'UPDATE posts SET title = ?, content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [title.trim(), content.trim(), postId]
    );
    
    const updatedPost = await db.get(`
      SELECT p.*, u.username AS author_username
      FROM posts p
      JOIN users u ON p.author_id = u.id
      WHERE p.id = ?
    `, [postId]);
    
    res.json({
      message: 'Post updated successfully',
      post: updatedPost
    });
  } catch (error) {
    console.error('Update Post Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete Post
app.delete('/api/posts/:id', authenticateToken, async (req, res) => {
  const postId = parseInt(req.params.id);
  
  try {
    const db = await getDb();
    
    // Verify post ownership
    const post = await db.get('SELECT * FROM posts WHERE id = ?', [postId]);
    
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }
    
    if (post.author_id !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to delete this post' });
    }
    
    // Delete post (comments will cascade delete)
    await db.run('DELETE FROM posts WHERE id = ?', [postId]);
    
    res.json({ message: 'Post deleted successfully' });
  } catch (error) {
    console.error('Delete Post Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});


// COMMENTS API
// Add Comment
app.post('/api/posts/:id/comments', authenticateToken, async (req, res) => {
  const postId = parseInt(req.params.id);
  const { content } = req.body;
  
  if (!content || !content.trim()) {
    return res.status(400).json({ error: 'Comment content cannot be empty' });
  }

  try {
    const db = await getDb();
    
    // Verify post exists
    const post = await db.get('SELECT id FROM posts WHERE id = ?', [postId]);
    if (!post) {
      return res.status(404).json({ error: 'Post not found' });
    }
    
    // Insert comment
    const result = await db.run(
      'INSERT INTO comments (post_id, author_id, content) VALUES (?, ?, ?)',
      [postId, req.user.id, content.trim()]
    );
    
    const newComment = {
      id: result.lastID,
      post_id: postId,
      author_id: req.user.id,
      author_username: req.user.username,
      content: content.trim(),
      created_at: new Date().toISOString()
    };
    
    res.status(201).json({
      message: 'Comment added successfully',
      comment: newComment
    });
  } catch (error) {
    console.error('Add Comment Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete Comment
app.delete('/api/comments/:id', authenticateToken, async (req, res) => {
  const commentId = parseInt(req.params.id);
  
  try {
    const db = await getDb();
    
    // Get comment and post detail
    const comment = await db.get(`
      SELECT c.*, p.author_id AS post_author_id
      FROM comments c
      JOIN posts p ON c.post_id = p.id
      WHERE c.id = ?
    `, [commentId]);
    
    if (!comment) {
      return res.status(404).json({ error: 'Comment not found' });
    }
    
    // Check auth: only comment author or post author can delete it
    if (comment.author_id !== req.user.id && comment.post_author_id !== req.user.id) {
      return res.status(403).json({ error: 'You are not authorized to delete this comment' });
    }
    
    await db.run('DELETE FROM comments WHERE id = ?', [commentId]);
    
    res.json({ message: 'Comment deleted successfully' });
  } catch (error) {
    console.error('Delete Comment Error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Catch-all route to serve SPA frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Init DB and Start Server
async function startServer() {
  try {
    await initDb();
    app.listen(PORT, () => {
      console.log(`Server is running at http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
