"""Switch a staged gateway release and recover the previous container on failure."""

from shlex import quote


GATEWAY = 'zhiyun-gateway'
RELEASE_LABEL = 'org.zhiyun.gateway.release'


def activate_gateway(command, *, previous_id, parked_name, release_tag, install_files,
                     start_candidate, verify_candidate, restore_files, verify_restored):
    def containers(*filters):
        args = ' '.join('--filter ' + quote(value) for value in filters)
        return command('docker ps --all --quiet --no-trunc ' + args).split()

    gateway_filter = 'name=^/' + GATEWAY + '$'
    if containers(gateway_filter) != [previous_id]:
        raise RuntimeError('Gateway identity changed while the release was being staged.')

    files_touched = False
    try:
        command('docker stop --time 130 ' + quote(previous_id))
        command('docker rename ' + quote(previous_id) + ' ' + quote(parked_name))
        files_touched = True
        install_files()
        start_candidate()
        return verify_candidate()
    except BaseException as error:
        try:
            current = containers(gateway_filter)
            if current and current != [previous_id]:
                if current != containers(gateway_filter, 'label=' + RELEASE_LABEL + '=' + release_tag):
                    raise RuntimeError('The active gateway was changed by another operation.')
                command('docker rm -f ' + quote(current[0]))
            if files_touched:
                restore_files()
            if current != [previous_id]:
                command('docker rename ' + quote(previous_id) + ' ' + GATEWAY)
            command('docker start ' + quote(previous_id))
            verify_restored()
        except Exception as rollback_error:
            raise RuntimeError(
                'Gateway activation and rollback failed. Recover from the saved release before retrying.'
            ) from rollback_error
        raise RuntimeError('Activation failed. The previous gateway was restored and is healthy.') from error
