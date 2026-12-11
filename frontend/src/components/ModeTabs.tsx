import { NavLink } from "react-router-dom";

export default function ModeTabs() {
  const tabClass = ({ isActive }: { isActive: boolean }) =>
    `flex-1 text-center text-sm font-medium py-2 rounded-lg transition ${
      isActive ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
    }`;
  return (
    <nav className="flex gap-1 bg-gray-200 rounded-xl p-1" aria-label="How to split">
      <NavLink to="/" end className={tabClass}>Split equally</NavLink>
      <NavLink to="/receipt" className={tabClass}>Scan a receipt</NavLink>
    </nav>
  );
}
