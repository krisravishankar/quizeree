# Quizeree

An online collaborative quiz game — create a quiz room, share the room code with friends, and play together in real time.

> Quizeree is the revival and rebrand of the original **Quizzo** project.

## Project structure

| Folder | Description |
|---|---|
| `Quizeree.Web.Api` | ASP.NET Core Web API (Entity Framework Core, SQL Server / MySQL / SQLite) |
| `quizeree-spa-react` | React + TypeScript single-page app (Create React App) |

## Running locally

**API**

```bash
cd Quizeree.Web.Api/Quizeree.Api
dotnet ef database update
dotnet run
```

**Frontend**

```bash
cd quizeree-spa-react
npm install
npm start
```

Point the frontend at your local API by switching `apiUrl` in `quizeree-spa-react/src/environments/environment.dev.ts`.
