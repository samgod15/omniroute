# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a small repository of utility scripts and web projects created with Claude Code. The main goal is to provide quick, useful tools that are easy to run and extend.

## Commands

### Running Projects
- **Claude Code Web Studio (1-Click)**: Double click `Launch-Web-Studio.bat` or the "Claude Code Web Studio" desktop shortcut. Automatically sets OmniRoute environment variables, starts server, and opens browser at `http://localhost:3000`.
- **Claude Code Web Studio (CLI)**: Run with Node.js: `node server.js` then open `http://localhost:3000`
- **Tic Tac Toe**: Open `tictactoe.html` in any web browser (no build process required)
- **today.js**: Run with Node.js: `node today.js`

### Git Workflow
The repository follows a strict workflow:
- **ALWAYS commit and push changes to GitHub after each substantive change**
- Never complete substantial work without committing it
- GitHub repo: https://github.com/samgod15/omniroute
- Remote is set up as `origin` pointing to the master branch
- Always use clear, descriptive commit messages so work is never lost or hard to understand
- Regular commits ensure we always have a saved version of the current project state

## Architecture

### Claude Code Web Studio (`server.js`, `public/`)
- Native Node.js HTTP server streaming Server-Sent Events (SSE)
- Bridges web client to `claude` CLI via `--output-format stream-json`
- Supports full multi-turn session persistence, visual diffs, and tool tracking
- Connects to OmniRoute local router on port 20128

### Tic Tac Toe Game (`tictactoe.html`)
- Single-file HTML game (all CSS and JS embedded)
- Uses vanilla JavaScript with DOM manipulation
- State managed in `boardState` array and `currentPlayer` variable
- No external dependencies (works standalone)

### today.js
- Simple Node.js script demonstrating CLI utility pattern
- Prints date and PowerShell tips using Node's built-in Date object

## Token Efficiency

- For changes under ~20 lines or single-file fixes, skip brainstorming and planning skills; just make the smallest change.
- Use `claude-mem:smart-explore` / `smart_outline` / `smart_unfold` instead of reading whole files.
- Check `mem-search` before re-investigating a problem that may already be solved.
- Use the `Explore` agent for broad searches; avoid `code-review --max`/`ultra` unless asked.

## Development Philosophy

- Keep projects self-contained and simple
- Avoid complex build processes for small utilities
- Focus on "good enough" solutions over complex architectures
- All web content uses vanilla technologies (no frameworks)

## Local Development Notes

- No local development server required for HTML projects
- For Node.js scripts, run from repository root
- GitHub repository is the primary source of truth