import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import NewPad from "./pages/NewPad";
import Pad from "./pages/Pad";
import "./styles.css";

const router = createBrowserRouter([
  { path: "/", element: <NewPad /> },
  { path: "/p/:slug", element: <Pad /> },
]);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>
);
