// The account as the server sees it right now.
import { getMe } from '../../api/auth/authApi';
import { LoadMessage } from '../../components/Messages';
import useFetch from '../../hooks/useFetch';

export default function AccountPage() {
  const request = useFetch(getMe);
  const me = request.data;

  return (
    <div className="box small">
      <h1>My account</h1>
      <LoadMessage request={request} />
      {me && (
        <table>
          <tbody>
            <tr>
              <th>Name</th>
              <td>{me.name}</td>
            </tr>
            <tr>
              <th>Email</th>
              <td>{me.email}</td>
            </tr>
            <tr>
              <th>Role</th>
              <td>{me.role}</td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
