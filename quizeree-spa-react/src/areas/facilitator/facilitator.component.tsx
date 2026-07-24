import React, { Component } from 'react';
import classes from './facilitator.module.css';
import { config } from '../../environments/environment.dev';
import axios from 'axios';
import { Link } from 'react-router-dom';

interface IPlayerProgress {
    name: string;
    completed: number;
}

interface IFacQuestion {
    questionText: string;
    answers: string[];
}

interface IFacilitatorState {
    roomCode: string;
    adminCode: string;
    total: number;
    players: IPlayerProgress[];
    loaded: boolean;
    questions: IFacQuestion[];
    showQuestions: boolean;
}

class Facilitator extends Component<any, IFacilitatorState> {
    private pollInterval?: ReturnType<typeof setInterval>;

    constructor(props: any) {
        super(props);
        this.state = {
            roomCode: '',
            adminCode: '',
            total: 0,
            players: [],
            loaded: false,
            questions: [],
            showQuestions: false,
        };
    }

    componentDidMount = async () => {
        const roomCode = this.props.match.params.roomCode;
        const adminCode = this.props.match.params.adminCode;
        this.setState({ roomCode, adminCode });
        this.props.showLoader(true);

        // Validate the admin code before showing the dashboard. This call also
        // returns the questions with their answers; we keep the option text but
        // drop the correct-answer flag so it is never sent to the DOM.
        try {
            const resp = await axios.get<{
                questions: {
                    questionText: string;
                    answers: { answerText: string }[];
                }[];
            }>(
                `${config.apiUrl}quizrooms/GetQuizRoomForAdmin/${roomCode}/${adminCode}`
            );
            this.setState({
                questions: (resp.data.questions || []).map((q) => ({
                    questionText: q.questionText,
                    answers: (q.answers || []).map((a) => a.answerText),
                })),
            });
        } catch (err) {
            this.props.hideLoader();
            this.props.history.replace('/');
            return;
        }

        await this.refresh();
        this.props.hideLoader();
        this.pollInterval = setInterval(this.refresh, 3000);
    };

    componentWillUnmount = () => {
        if (this.pollInterval) {
            clearInterval(this.pollInterval);
            this.pollInterval = undefined;
        }
    };

    onToggleQuestions = () => {
        this.setState((s) => ({ showQuestions: !s.showQuestions }));
    };

    refresh = async () => {
        try {
            const roomCode = this.props.match.params.roomCode;
            const resp = await axios.get<{
                total: number;
                players: IPlayerProgress[];
            }>(`${config.apiUrl}quizrooms/${roomCode}/GetPlayerProgress`);
            this.setState({
                total: resp.data.total,
                players: resp.data.players,
                loaded: true,
            });
        } catch (err) {
            // Keep the last snapshot on a transient poll failure.
        }
    };

    render() {
        const { players, total } = this.state;

        let body = <p className={classes.empty}>Loading&hellip;</p>;
        if (this.state.loaded) {
            if (players.length === 0) {
                body = (
                    <p className={classes.empty}>
                        No players have joined yet. Share the room code{' '}
                        <strong>{this.state.roomCode}</strong> to get started.
                    </p>
                );
            } else {
                body = (
                    <table className={classes.table}>
                        <thead>
                            <tr>
                                <th>Player</th>
                                <th>Questions Completed</th>
                                <th className={classes.progressHeader}>Progress</th>
                            </tr>
                        </thead>
                        <tbody>
                            {players.map((p) => {
                                const pct =
                                    total > 0
                                        ? Math.round((p.completed / total) * 100)
                                        : 0;
                                const done = total > 0 && p.completed >= total;
                                return (
                                    <tr key={p.name}>
                                        <td className={classes.name}>{p.name}</td>
                                        <td className={classes.count}>
                                            {p.completed} / {total}
                                            {done && (
                                                <span className={classes.done}>
                                                    {' '}
                                                    &#10003; done
                                                </span>
                                            )}
                                        </td>
                                        <td className={classes.progressCell}>
                                            <div className={classes.progressTrack}>
                                                <div
                                                    className={classes.progressBar}
                                                    style={{ width: `${pct}%` }}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                );
            }
        }

        return (
            <div className={classes.facilitator}>
                <div className={classes.container}>
                    <div className={classes.header}>
                        <div>
                            <h1 className={classes.title}>Facilitator View</h1>
                            <div className={classes.subtitle}>
                                Room <span>{this.state.roomCode}</span> &middot;{' '}
                                {players.length} player
                                {players.length === 1 ? '' : 's'} registered
                            </div>
                        </div>
                        <div className={classes.live}>
                            <span className={classes.dot} /> Live &middot; auto-refresh
                        </div>
                    </div>

                    {body}

                    <div className={classes.questionsSection}>
                        <button
                            className="button clear-button"
                            onClick={this.onToggleQuestions}
                        >
                            {this.state.showQuestions ? 'Hide' : 'Show'} Questions
                            {' '}({this.state.questions.length})
                        </button>
                        {this.state.showQuestions && (
                            <ol className={classes.questionList}>
                                {this.state.questions.map((q, i) => (
                                    <li key={i} className={classes.questionItem}>
                                        <div className={classes.qText}>
                                            {q.questionText}
                                        </div>
                                        <ul className={classes.answerList}>
                                            {q.answers.map((a, j) => (
                                                <li key={j}>
                                                    <span
                                                        className={
                                                            classes.optLetter
                                                        }
                                                    >
                                                        {String.fromCharCode(
                                                            65 + j
                                                        )}
                                                    </span>
                                                    {a}
                                                </li>
                                            ))}
                                        </ul>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>

                    <div className={classes.actions}>
                        <Link
                            to={`/create-game/${this.state.roomCode}/${this.state.adminCode}`}
                        >
                            <button className="button primary-button">
                                Back to Game Controls
                            </button>
                        </Link>
                    </div>
                </div>
            </div>
        );
    }
}

export default Facilitator;
