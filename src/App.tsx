import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import Layout from "@/components/Layout/Layout";
import Dashboard from "@/pages/Dashboard/Dashboard";
import Workshop from "@/pages/Workshop/Workshop";
import Classroom from "@/pages/Classroom/Classroom";
import StudentSpace from "@/pages/StudentSpace/StudentSpace";

export default function App() {
  return (
    <Router>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="student-space" element={<StudentSpace />} />
          <Route path="workshop" element={<Workshop />} />
          <Route path="classroom" element={<Classroom />} />
        </Route>
      </Routes>
    </Router>
  );
}
