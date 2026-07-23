import React, { FunctionComponent, Fragment } from 'react'
import { IQuestion } from '../../../interfaces/IQuestion';
import classes from './question-area.module.css';
import { config } from '../../../environments/environment.dev';
type QuestionAreaProps = {
    timer: number,
    question?: IQuestion,
    selectOption: any,
    selectedOption: string,
    questionNumber: number,
    duration?: number
}


const QuestionArea: FunctionComponent<QuestionAreaProps> = props => {
    const questionAreaClasses = [classes.questionArea];
    if (props.selectedOption) {
        questionAreaClasses.push(classes.optionSelected);
    }
    
    const optionLabels = ['A', 'B', 'C', 'D'];
    const options = props.question?.answers.map((answer, i) => {
        const isSelected = props.selectedOption === answer.id;
        const cssClasses = [classes.option]
        if (isSelected) {
            cssClasses.push(classes.selected)
        }
        return (
            <div key={answer.id}
                className={cssClasses.join(' ')}
                onClick={() => { props.selectOption(props.question?.id, answer.id) }}>
                <small>{optionLabels[i]}.</small> {answer.answerText}
            </div>
        )
    })
    const timerDuration = props.duration && props.duration > 0 ? props.duration : config.questionTime;
    const timerWidth = Math.max(0, Math.min(100, (props.timer / timerDuration) * 100));
    return (
        <Fragment>
            <div className={classes.timer} style={{width: timerWidth.toString() + '%'}}></div>
            <div className={questionAreaClasses.join(' ')}>
                <div className={classes.questionText}>
                    <small>Q. </small>{props.question?.questionText}
                </div>
                {options}
            </div>
        </Fragment>

    )
}

export default QuestionArea;