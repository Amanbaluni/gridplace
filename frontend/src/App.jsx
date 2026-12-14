import BoardPage from "./pages/BoardPage.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";

export default function App() {
  return (
    <ErrorBoundary>
      <BoardPage />
    </ErrorBoundary>
  );
}
