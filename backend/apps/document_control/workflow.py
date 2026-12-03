"""Assignment rules shared by document and change-request workflows."""


def eligible_assignee(user):
    return bool(user and user.is_active and user.role != 'operator')


def can_review_dcr(user):
    return eligible_assignee(user) and (
        user.role == 'inspector' or user.has_access('document.dcr.review')
    )


def can_approve_dcr(user):
    return eligible_assignee(user) and (
        user.role == 'inspector' or user.has_access('document.dcr.approve')
    )
