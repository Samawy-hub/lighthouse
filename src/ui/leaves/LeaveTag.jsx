import React from 'react';
import Text from '../parts/Text.jsx';
import { leaveColor, leaveName } from './words.js';

export default function LeaveTag({ leave, waiting = false }) {
  return (
    <span className={`lt${waiting ? ' w' : ''}`} style={{ '--c': leaveColor(leave) }}>
      <Text text={`${leaveName(leave)}${waiting ? ', waiting' : ''}`} />
    </span>
  );
}
