import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';

/**
 * Compatibility shim so the existing class components (written for
 * react-router v5) keep working after the upgrade to react-router v6.
 *
 * v6 removed the injected `match`/`history` route props and the component
 * classes read `this.props.match.params` and call `this.props.history.push`.
 * This HOC rebuilds a minimal v5-shaped `match`/`history` from v6 hooks.
 */
export function withRouter<P extends object>(Component: React.ComponentType<any>) {
  return function WithRouterWrapper(props: P) {
    const params = useParams();
    const navigate = useNavigate();

    const match = { params };
    const history = {
      push: (to: string) => navigate(to),
      replace: (to: string) => navigate(to, { replace: true }),
    };

    return <Component {...props} match={match} history={history} navigate={navigate} />;
  };
}
